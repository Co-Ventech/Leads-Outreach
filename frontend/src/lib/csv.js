function escapeCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function downloadCsv(filename, rows) {
  const csv = rows.map((row) => row.map(escapeCell).join(',')).join('\r\n');
  // BOM keeps Excel from mangling UTF-8 names and company text.
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function stamp() {
  return new Date().toISOString().slice(0, 10);
}

export function exportCompaniesCsv(companies = []) {
  const header = [
    'Company',
    'Website',
    'Sector',
    'Sub Sector',
    'Location',
    'Region',
    'Tier',
    'Stage',
    'Contact 1 Name',
    'Contact 1 Title',
    'Contact 1 Email',
    'Contact 1 LinkedIn',
    'Contact 1 Phone',
    'Contact 2 Name',
    'Contact 2 Title',
    'Contact 2 Email',
    'Contact 2 LinkedIn',
    'Contact 2 Phone',
    'Signal / Why',
    'Angle',
    'Qualification',
  ];
  const rows = companies.map((company) => {
    const contacts = company.contacts || [];
    const p1 = contacts.find((c) => Number(c.persona_slot) === 1) || contacts[0] || {};
    const p2 = contacts.find((c) => Number(c.persona_slot) === 2) || contacts[1] || {};
    const qualification =
      contacts.find((c) => c.qualification_status === 'Qualified')?.qualification_status ||
      contacts.find((c) => c.qualification_status === 'Not Qualified')?.qualification_status ||
      '';
    return [
      company.company_name,
      company.website,
      company.sector,
      company.sub_sector,
      company.location_raw,
      company.region_bucket,
      company.tier,
      company.pipeline_stage,
      p1.full_name,
      p1.role_title,
      p1.email,
      p1.linkedin_url,
      p1.personal_phone,
      p2.full_name,
      p2.role_title,
      p2.email,
      p2.linkedin_url,
      p2.personal_phone,
      company.signal_or_why,
      company.angle,
      qualification,
    ];
  });
  downloadCsv(`coventech-leads-${stamp()}.csv`, [header, ...rows]);
}

export function exportLsaLeadsCsv(leads = []) {
  const header = [
    'Name',
    'Company',
    'Job Title',
    'Email',
    'Country',
    'City',
    'State',
    'Timezone',
    'Status',
    'Qualification',
    'Last Sent',
    'Next Follow-up',
    'Reply Preview',
  ];
  const rows = leads.map((lead) => [
    lead.name,
    lead.company_name,
    lead.job_title,
    lead.email,
    lead.country,
    lead.city,
    lead.state,
    lead.timezone,
    lead.status,
    lead.qualification_status,
    lead.date_sent,
    lead.follow_up,
    lead.reply_preview,
  ]);
  downloadCsv(`coventech-lsa-leads-${stamp()}.csv`, [header, ...rows]);
}
