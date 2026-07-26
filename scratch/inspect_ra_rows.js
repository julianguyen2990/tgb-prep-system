const xlsx = require('xlsx');
const path = require('path');

const filePath = path.join(__dirname, '..', 'Tchrist X RA Team TX Prep.xlsx');

try {
  const workbook = xlsx.readFile(filePath);
  const sheet = workbook.Sheets['RA- In Store'];
  const data = xlsx.utils.sheet_to_json(sheet, { defval: '', header: 1 });
  console.log(`Total rows (raw): ${data.length}`);
  
  // print first 40 rows
  for (let i = 0; i < Math.min(data.length, 40); i++) {
    const hasValue = data[i].some(val => val !== '');
    if (hasValue) {
      console.log(`Row ${i}:`, data[i].map((val, idx) => `${idx}:${val}`).filter(v => !v.endsWith(':')));
    }
  }
} catch (error) {
  console.error('Error reading excel file:', error);
}
