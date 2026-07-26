const fs = require('fs');
const path = require('path');
const appJsPath = path.join(__dirname, '..', 'public', 'app.js');

try {
  const content = fs.readFileSync(appJsPath, 'utf8');
  const lines = content.split('\n');
  
  const query = 'function renderRa';
  const matches = [];
  lines.forEach((line, idx) => {
    if (line.includes(query)) {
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
