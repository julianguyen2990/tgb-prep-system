const fs = require('fs');
const path = require('path');

// Load local .env file if available
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const envLines = fs.readFileSync(envPath, 'utf8').split('\n');
  envLines.forEach(line => {
    const parts = line.split('=');
    if (parts.length >= 2 && !line.startsWith('#')) {
      const key = parts[0].trim();
      const val = parts.slice(1).join('=').trim();
      if (key && !process.env[key]) process.env[key] = val;
    }
  });
}

module.exports = {
  // Discord Bot Token
  DISCORD_TOKEN: process.env.DISCORD_TOKEN || "",
  
  // Discord Channel IDs
  CHANNEL_ID: process.env.CHANNEL_ID || "1521740010993483971",
  FBM_SHIPPED_CHANNEL_ID: process.env.FBM_SHIPPED_CHANNEL_ID || "1522603469075255477",
  FBA_CHANNEL_ID: process.env.FBA_CHANNEL_ID || "1522603504802201790",
  RA_CHANNEL_IDS: process.env.RA_CHANNEL_IDS ? process.env.RA_CHANNEL_IDS.split(',') : ["1525025960229867633", "1525028651790499902"],
  
  // Dashboard Server Webhook URL
  GOOGLE_WEBAPP_URL: process.env.GOOGLE_WEBAPP_URL || `http://localhost:${process.env.PORT || 3000}/api/webhook`,
  
  // Gemini AI Key
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
  
  // AfterShip API Key
  AFTERSHIP_API_KEY: process.env.AFTERSHIP_API_KEY || ""
};
