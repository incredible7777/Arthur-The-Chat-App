import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import User from "../models/user.js";
import Otp from "../models/otp.js";
import { sendOtpEmail } from "../services/mailservice.js";
import { redis, isRedisReady } from "../config/redis.js";
import { REDIS_KEYS, REDIS_TTLS } from "../services/redisService.js";
import { enqueueGuestCleanup } from "../queues/arthurQueue.js";

/**
 * 1. REQUEST OTP
 * Generates a 6-digit OTP code, hashes it, stores it in MongoDB, and emails it.
 */
export const sendOtp = async (req, res) => {
  let cleanEmail;

  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ message: "Email is required" });
    }

    cleanEmail = email.toLowerCase().trim();

    const existingUser = await User.findOne({ email: cleanEmail }).select("isBanned").lean();
    if (existingUser?.isBanned) {
      return res.status(403).json({
        banned: true,
        message: "Your account has been banned by an administrator. Contact an admin to unban it.",
      });
    }

    const timestamp = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" });
    console.log(`📩 [NEW OTP REQUEST] Email: ${cleanEmail} | IST Time: ${timestamp}`);

    // Generate cryptographically secure 6-digit code
    const otpCode = crypto.randomInt(100000, 1000000).toString();

    // Hash the OTP code before storing
    const salt = await bcrypt.genSalt(10);
    const otpHash = await bcrypt.hash(otpCode, salt);

    // Feature 4: Store OTP hash in Redis with 5-minute TTL (EX 300) and reset fail counter.
    // Falls back to MongoDB Otp collection automatically if Redis is not connected.
    if (isRedisReady()) {
      const pipeline = redis.pipeline();
      pipeline.set(REDIS_KEYS.otp(cleanEmail), otpHash, "EX", REDIS_TTLS.OTP);
      pipeline.del(REDIS_KEYS.otpFails(cleanEmail));
      await pipeline.exec();
    } else {
      await Otp.deleteMany({ email: cleanEmail });
      await Otp.create({
        email: cleanEmail,
        otpHash,
      });
    }

    console.log(`🔑 [DB OTP CODE FOR ${cleanEmail}]: ${otpCode}`);

    // Send the email with accurate status logging
    try {
      const mailResult = await sendOtpEmail(cleanEmail, otpCode);
      if (mailResult && (mailResult.messageId || mailResult.id || mailResult.success === true)) {
        console.log(`🎉 [EMAIL DELIVERED TO INBOX] for ${cleanEmail}: ${otpCode}`);
      } else {
        console.log(`⚠️ [EMAIL TIMED OUT ON RENDER CLOUD] Code stored in DB for ${cleanEmail}: ${otpCode}`);
      }
    } catch (mailError) {
      console.error(`⚠️ [MAIL DELIVERY TIMEOUT for ${cleanEmail}]:`, mailError.message);
    }

    return res.status(200).json({
      success: true,
      message: `OTP sent successfully to ${cleanEmail}`,
    });
  } catch (error) {
    console.error("Error in sendOtp:", error);

    if (cleanEmail) {
      if (isRedisReady()) {
        await redis.del(REDIS_KEYS.otp(cleanEmail), REDIS_KEYS.otpFails(cleanEmail));
      } else {
        await Otp.deleteMany({ email: cleanEmail });
      }
    }

    return res.status(500).json({ message: error.message || "Failed to process OTP request" });
  }
};

/**
 * 2. VERIFY OTP & LOGIN / REGISTER
 */
export const verifyOtp = async (req, res) => {
  try {
    const { email, otp, username } = req.body;

    if (!email || !otp) {
      return res.status(400).json({ message: "Email and OTP code are required" });
    }

    const cleanEmail = email.toLowerCase().trim();
    const MAX_OTP_FAILS = 5;

    // Feature 4: Verify OTP from Redis + enforce 5-attempt brute-force lock.
    // Falls back to MongoDB Otp model if Redis is unavailable.
    if (isRedisReady()) {
      const failsKey = REDIS_KEYS.otpFails(cleanEmail);
      const otpKey = REDIS_KEYS.otp(cleanEmail);

      const currentFails = Number((await redis.get(failsKey)) || 0);
      if (currentFails >= MAX_OTP_FAILS) {
        return res.status(429).json({
          message: "Too many wrong OTP attempts. Please request a new verification code.",
        });
      }

      const storedHash = await redis.get(otpKey);
      if (!storedHash) {
        return res.status(400).json({
          message: "OTP has expired or is invalid. Please request a new one.",
        });
      }

      const isValidOtp = await bcrypt.compare(otp, storedHash);
      if (!isValidOtp) {
        const updatedFails = await redis.incr(failsKey);
        if (updatedFails === 1) {
          await redis.expire(failsKey, REDIS_TTLS.OTP);
        }
        // Burn the OTP immediately after 5 failed guesses to block brute-force attacks
        if (updatedFails >= MAX_OTP_FAILS) {
          await redis.del(otpKey);
          return res.status(429).json({
            message: "Too many failed attempts. OTP invalidated — please request a new code.",
          });
        }
        return res.status(400).json({
          message: `Invalid OTP code. ${MAX_OTP_FAILS - updatedFails} attempt(s) remaining.`,
        });
      }

      // Single-use cleanup: delete OTP and fail counter after successful verification
      await redis.del(otpKey, failsKey);
    } else {
      const otpRecord = await Otp.findOne({ email: cleanEmail });

      if (!otpRecord) {
        return res.status(400).json({ message: "OTP has expired or is invalid. Please request a new one." });
      }

      const isValidOtp = await bcrypt.compare(otp, otpRecord.otpHash);
      if (!isValidOtp) {
        return res.status(400).json({ message: "Invalid OTP code. Please check and try again." });
      }

      await Otp.deleteOne({ _id: otpRecord._id });
    }

    // Check if user already exists
    let user = await User.findOne({ email: cleanEmail });

    if (user?.isBanned) {
      return res.status(403).json({
        banned: true,
        message: "Your account has been banned by an administrator. Contact an admin to unban it.",
      });
    }

    const adminEmail = (process.env.ADMIN_EMAIL || "incredible.a77@gmail.com").toLowerCase().trim();
    const isOwnerAdmin = cleanEmail === adminEmail;

    // If new user, create user profile
    if (!user) {
      const defaultUsername = username || cleanEmail.split("@")[0];
      const avatarSeed = encodeURIComponent(defaultUsername);

      user = await User.create({
        email: cleanEmail,
        username: defaultUsername,
        avatar: `https://api.dicebear.com/7.x/bottts/svg?seed=${avatarSeed}`,
        isAdmin: isOwnerAdmin,
      });
    } else if (isOwnerAdmin && !user.isAdmin) {
      // Ensure owner admin email always has isAdmin = true
      user.isAdmin = true;
      await user.save();
    }

    // Generate JWT Auth Token
    const token = jwt.sign(
      { userId: user._id, email: user.email, isAdmin: user.isAdmin },
      process.env.JWT_SECRET || "ArthurSecretKey123",
      { expiresIn: "30d" }
    );

    return res.status(200).json({
      success: true,
      token,
      user: {
        _id: user._id,
        email: user.email,
        username: user.username,
        avatar: user.avatar,
        isAdmin: user.isAdmin,
      },
    });
  } catch (error) {
    console.error("Error in verifyOtp:", error);
    return res.status(500).json({ message: "OTP verification failed", error: error.message });
  }
};

/**
 * 3. GUEST MODE LOGIN
 */
export const guestLogin = async (req, res) => {
  try {
    const randomGuestNum = Math.floor(1000 + Math.random() * 9000);
    const guestEmail = `guest_${randomGuestNum}@arthur.chat`;
    const guestUsername = `Guest_${randomGuestNum}`;

    let user = await User.create({
      email: guestEmail,
      username: guestUsername,
      avatar: `https://api.dicebear.com/7.x/bottts/svg?seed=${guestUsername}`,
      isGuest: true,
    });

    console.log(`👤 [GUEST MODE LOGIN] New guest user created: ${user.username}`);

    // Schedule automatic BullMQ cleanup of this temporary guest & their messages in 24h
    try {
      const queued = await enqueueGuestCleanup({ userId: user._id });
      if (queued) {
        console.log(`🧹 [BULLMQ] Scheduled 24h auto-cleanup for ${user.username}`);
      }
    } catch (queueErr) {
      console.warn("⚠️ Guest cleanup scheduling warning:", queueErr.message);
    }

    const token = jwt.sign(
      { userId: user._id, email: user.email, isAdmin: false },
      process.env.JWT_SECRET || "ArthurSecretKey123",
      { expiresIn: "7d" }
    );

    return res.status(200).json({
      success: true,
      token,
      user: {
        _id: user._id,
        email: user.email,
        username: user.username,
        avatar: user.avatar,
        isGuest: true,
      },
    });
  } catch (error) {
    console.error("Error in guestLogin:", error);
    return res.status(500).json({ message: "Guest login failed", error: error.message });
  }
};
