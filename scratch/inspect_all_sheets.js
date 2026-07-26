const xlsx = require('xlsx');
const path = require('path');

const filePath = path.join(__dirname, '..', 'Tchrist X RA Team TX Prep.xlsx');

try {
  const workbook = xlsx.readFile(filePath);
  console.log('SheetNames:', workbook.SheetNames);
  
  workbook.SheetNames.forEach(name => {
    const sheet = workbook.Sheets[name];
    const range = sheet['!ref'];
    console.log(`Sheet: ${name}, Range: ${range}`);
    const data = xlsx.utils.sheet_to_json(sheet, { defval: '' });
    console.log(`  Parsed rows: ${data.length}`);
    const nonEmpty = data.filter(row => {
      return Object.values(row).some(v => v !== '');
    });
    console.log(`  Non-empty parsed rows: ${nonEmpty.length}`);
    if (nonEmpty.length > 0) {
      console.log(`  Sample row:`, nonEmpty[0]);
    }
  });
} catch (error) {
  console.error(error);
}
