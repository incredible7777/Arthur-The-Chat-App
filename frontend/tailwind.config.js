/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#19191e",
        muted: "#625d56",
        paper: "#ede5d7",
        ivory: "#f7f0e3",
        surface: "#e8dfcf",
        line: "#d6cbb9",
        outline: "#b5aa98",
        accent: { DEFAULT: "#29292f", dark: "#101014", light: "#ddd1bd" },
        success: { DEFAULT: "#086349", light: "#e2ebdd" },
      },
      fontFamily: {
        sans: ['"DM Sans Variable"', "system-ui", "sans-serif"],
      },
      boxShadow: {
        panel: "0 16px 54px #211d1822, 0 3px 10px #211d180a",
      },
    },
  },
  plugins: [],
};
