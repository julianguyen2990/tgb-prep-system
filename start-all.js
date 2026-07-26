const { fork } = require('child_process');

console.log("=================================================");
console.log("🚀 KHỞI ĐỘNG HỆ THỐNG TGB PREP BOT & DASHBOARD");
console.log("=================================================");

// Khởi động server API + Dashboard
const server = fork('server.js');
console.log("📡 Đang chạy API Server & Dashboard...");

// Khởi động Discord Bot
const bot = fork('bot.js');
console.log("🤖 Đang chạy Discord Bot...");

// Lắng nghe sự kiện kết thúc tiến trình để kill cả hai
process.on('SIGINT', () => {
  console.log("\n👋 Đang dừng toàn bộ dịch vụ...");
  server.kill();
  bot.kill();
  process.exit();
});
