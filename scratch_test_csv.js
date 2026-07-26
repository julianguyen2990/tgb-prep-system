const fs = require('fs');

function parseMasterCsv() {
  const csvPath = 'd:\\AMZ VEEFOOD APP\\SHEET\\Master data AMAZON - VEEFOOD - Updated.csv';
  if (!fs.existsSync(csvPath)) {
    console.log("No CSV found");
    return;
  }
  
  const content = fs.readFileSync(csvPath, 'utf8');
  const lines = content.split(/\r?\n/);
  
  function parseCSVLine(text) {
    const result = [];
    let curVal = "";
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        result.push(curVal.trim());
        curVal = "";
      } else {
        curVal += char;
      }
    }
    result.push(curVal.trim());
    return result;
  }

  console.log("Header parts:");
  console.log(parseCSVLine(lines[0]));

  console.log("\nFirst 5 parsed items:");
  let count = 0;
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const parts = parseCSVLine(lines[i]);
    const asin = parts[6];
    const title = parts[10];
    if (asin && title && asin.startsWith('B0')) {
      console.log(`ASIN: ${asin} | Title: ${title.substring(0, 50)}...`);
      count++;
      if (count >= 5) break;
    }
  }
}

parseMasterCsv();
