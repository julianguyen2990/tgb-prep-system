const fs = require('fs');
const path = require('path');
const botJsPath = path.join(__dirname, '..', 'bot.js');

try {
  const content = fs.readFileSync(botJsPath, 'utf8');
  const lines = content.split('\n');
  
  const query = 'extract';
  const matches = [];
  lines.forEach((line, idx) => {
    if (line.toLowerCase().includes(query.toLowerCase())) {
      matches.push({ lineNum: idx + 1, content: line.trim() });
    }
  });
  
  console.log(`Found ${matches.length} matches for "${query}":`);
  matches.forEach(m => {
    console.log(`Line ${m.lineNum}: ${m.content}`);
  });
} catch (err) {
  console.error(err);
}
