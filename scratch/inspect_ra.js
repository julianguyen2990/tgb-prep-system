const xlsx = require('xlsx');
const path = require('path');

const filePath = path.join(__dirname, '..', 'Tchrist X RA Team TX Prep.xlsx');

try {
  const workbook = xlsx.readFile(filePath);
  
  workbook.SheetNames.forEach(sheetName => {
    console.log(`=========================================`);
    console.log(`SHEET: ${sheetName}`);
    console.log(`=========================================`);
    const sheet = workbook.Sheets[sheetName];
    const range = xlsx.utils.decode_range(sheet['!ref'] || 'A1:A1');
    console.log(`Range: ${sheet['!ref']}`);
    
    const data = xlsx.utils.sheet_to_json(sheet, { defval: '', header: 1 });
    console.log(`Total rows (raw): ${data.length}`);
    if (data.length > 0) {
      console.log('Header columns:', data[0]);
    }
    console.log('First 5 rows:');
    console.log(data.slice(1, 6));
  });
} catch (error) {
  console.error('Error reading excel file:', error);
}
