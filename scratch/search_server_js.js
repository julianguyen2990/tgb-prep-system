const fs = require('fs');
const path = require('path');
const serverJsPath = path.join(__dirname, '..', 'server.js');

try {
  const content = fs.readFileSync(serverJsPath, 'utf8');
  const lines = content.split('\n');
  
  const query = '/api/fba';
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
