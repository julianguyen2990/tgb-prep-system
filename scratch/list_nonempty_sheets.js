const xlsx = require('xlsx');
const path = require('path');

const filePath = path.join(__dirname, '..', 'Tchrist X RA Team TX Prep.xlsx');

try {
  const workbook = xlsx.readFile(filePath);
  console.log('All sheet names:', workbook.SheetNames);
  
  workbook.SheetNames.forEach(sheetName => {
    const sheet = workbook.Sheets[sheetName];
    const data = xlsx.utils.sheet_to_json(sheet, { defval: '' });
    const nonEmptyCount = data.filter(row => Object.values(row).some(v => v !== '')).length;
    console.log(`Sheet "${sheetName}": ${nonEmptyCount} non-empty rows (using sheet_to_json)`);
  });
} catch (error) {
  console.error('Error:', error);
}
