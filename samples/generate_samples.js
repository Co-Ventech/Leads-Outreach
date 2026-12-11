import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const XLSX = require('../frontend/node_modules/xlsx/xlsx.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 1. Generate multi-sheet sample XLSX tracker
const wb = XLSX.utils.book_new();
const sheet1Rows = [
  {
    company_name: 'Gulf Retail Group',
    website: 'https://gulfretail.ae',
    sector: 'E-Commerce',
    location: 'Abu Dhabi, UAE',
    company_phone: '+97125550100',
    tier: 'Tier 1',
    Arabic: 'مجموعة الخليج للتجزئة',
    Coverage: 'UAE Omni-Channel',
    Signal: 'Black Friday Load Failures',
    Angle: 'Load & Performance Engineering',
    manualSeverity: 'CRITICAL',
    score: '96',
    contact_1_name: 'Rashid Al-Nuaimi',
    contact_1_role: 'Head of Digital',
    contact_1_email: 'rashid@gulfretail.ae',
    contact_2_name: 'Amira Al-Dhaheri',
    contact_2_role: 'VP Technology',
    contact_2_email: 'amira@gulfretail.ae',
    contact_2_mobile: '+971507778899',
  },
];
const sheet2Rows = [
  {
    company_name: 'Jeddah BioLabs',
    website: 'https://jeddahbiolabs.sa',
    sector: 'BioTech',
    location: 'Jeddah, KSA',
    company_phone: '+966126660200',
    tier: 'Tier 2',
    Arabic: 'مختبرات جدة الحيوية',
    Why: 'LIMS Cloud Migration',
    Angle: 'Compliance & API QA',
    score: '87',
    contact_1_name: 'Youssef Al-Ghamdi',
    contact_1_role: 'IT Operations Lead',
    contact_1_email: 'youssef@jeddahbiolabs.sa',
  },
];

XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet1Rows), 'UAE Accounts');
XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet2Rows), 'KSA Accounts');

const xlsxOut = path.join(__dirname, 'coventech_multi_sheet_leads.xlsx');
XLSX.writeFile(wb, xlsxOut);
console.log('Generated sample XLSX:', xlsxOut);

// 2. Generate structured DOCX-ready sample text brief
const txtBrief = `Company: Emirates Mobility AI
Website: https://emiratesmobility.ae
Sector: Automotive Tech
Location: Dubai, UAE
Company Phone: +97148889900
Tier: Tier 1
Arabic: الإمارات للتنقل الذكي
Signal: Autonomous Fleet Telemetry Rollout
Angle: Embedded QA & Edge AI Testing
Contact: Samir Haddad
Role: Director of Autonomy
Email: samir@emiratesmobility.ae
LinkedIn: https://linkedin.com/in/samir-haddad
Personal Phone: +971529991122
Notes: Evaluating third-party QA partners in Q1.
`;
fs.writeFileSync(path.join(__dirname, 'coventech_sample_brief.txt'), txtBrief, 'utf8');
console.log('Generated sample brief text for DOCX/text import testing.');
