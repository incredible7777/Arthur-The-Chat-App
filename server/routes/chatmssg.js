import express from "express";
import { VerifyToken } from "../middlewares/verifytoken.js";
import {
  getOrCreateRoom,
  createMessage,
  getMessagesByRoom,
  markMessagesAsRead,
  getUnreadCounts,
  deleteMessage,
  togglePinMessage,
  toggleReaction,
  scheduleMessage,
  getScheduledMessages,
  cancelScheduledMessage,
} from "../controllers/chatmssg.js";

const router = express.Router();

router.use(VerifyToken);

router.post("/room", getOrCreateRoom);
router.post("/send", createMessage);
router.post("/schedule", scheduleMessage);
router.get("/scheduled/:chatRoomId", getScheduledMessages);
router.delete("/scheduled/:messageId", cancelScheduledMessage);
router.post("/read", markMessagesAsRead);
router.get("/unread-counts", getUnreadCounts);
router.delete("/delete/:messageId", deleteMessage);
router.post("/pin/:messageId", togglePinMessage);
router.post("/react/:messageId", toggleReaction);
router.get("/:chatRoomId", getMessagesByRoom);

export default router;