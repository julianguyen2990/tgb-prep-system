const xlsx = require('xlsx');
const path = require('path');

const filePath = path.join(__dirname, '..', 'Tchrist X RA Team TX Prep.xlsx');

try {
  const workbook = xlsx.readFile(filePath);
  const sheet = workbook.Sheets['RA- In Store'];
  const data = xlsx.utils.sheet_to_json(sheet, { defval: '' });
  console.log('RA- In Store sheet data:', JSON.stringify(data, null, 2));
  
  // also get raw array format
  const rawData = xlsx.utils.sheet_to_json(sheet, { defval: '', header: 1 });
  console.log('RA- In Store sheet raw (first 10 rows):', JSON.stringify(rawData.slice(0, 10), null, 2));
} catch (error) {
  console.error('Error:', error);
}
