export const origins = {
  cehrd: 'https://cehrd.gov.np',
  customs: 'https://customs.gov.np',
  dnpwc: 'https://dnpwc.gov.np',
  doenv: 'https://doenv.gov.np',
  dofe: 'https://dofe.gov.np',
  dohs: 'https://dohs.gov.np',
  doli: 'https://doli.gov.np',
  dolma: 'https://dolma.gov.np',
  dotm: 'https://dotm.gov.np',
  dwri: 'https://dwri.gov.np',
  fcgo: 'https://fcgo.gov.np',
  ird: 'https://ird.gov.np',
  moald: 'https://moald.gov.np',
  mocit: 'https://moic.gov.np',
  mod: 'https://mod.gov.np',
  moest: 'https://moest.gov.np',
  moewri: 'https://moewri.gov.np',
  mofa: 'https://mofa.gov.np',
  mohp: 'https://mohp.gov.np',
  moics: 'https://moics.gov.np',
  mopit: 'https://moid.gov.np',
  mowcsc: 'https://mowcsc.gov.np',
  opmcm: 'https://opmcm.gov.np',
  tourism: 'https://tourism.gov.np',
  wecs: 'https://wecs.gov.np',
  oag: 'https://www.oag.gov.np',
  npc: 'https://npc.gov.np',
  nrb: 'https://www.nrb.org.np',
  mof: 'https://mof.gov.np',
  nso: 'https://nsonepal.gov.np',
};
export const governmentCdn = 'https://giwmscdnone.gov.np';

// NRB uses attachment landing pages and OAG hosts its own files.
// Ministries and departments use the shared government CDN.
export function isReportFile(source: string, link: string): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.username || url.password || url.protocol !== 'https:') return false;
  const pdf = /\.pdf$/i.test(url.pathname);
  if (source === 'nrb') {
    return url.origin === origins.nrb && (pdf || /^\/(red|fmd|bfr|fisd|bsd|mfd|psd|ofg)\//.test(url.pathname));
  }
  if (source === 'oag') return url.origin === 'https://oag.gov.np' && url.pathname.startsWith('/site_uploads/') && pdf;
  return Object.hasOwn(origins, source) && url.origin === governmentCdn && pdf;
}

export const publishers = {
  cehrd: 'Center for Education and Human Resource Development',
  customs: 'Department of Customs',
  dnpwc: 'Department of National Parks and Wildlife Conservation',
  doenv: 'Department of Environment',
  dofe: 'Department of Foreign Employment',
  dohs: 'Department of Health Services',
  doli: 'Department of Local Infrastructure',
  dolma: 'Department of Land Management and Archive',
  dotm: 'Department of Transport Management',
  dwri: 'Department of Water Resources and Irrigation',
  fcgo: 'Financial Comptroller General Office',
  ird: 'Inland Revenue Department',
  moald: 'Ministry of Agriculture, Forest and Environment',
  mocit: 'Ministry of Information and Communication',
  mod: 'Ministry of Defence',
  moest: 'Ministry of Education and Sports',
  moewri: 'Ministry of Energy, Water Resources and Irrigation',
  mofa: 'Ministry of Foreign Affairs',
  mohp: 'Ministry of Health and Food Safety',
  moics: 'Ministry of Industry, Commerce and Supplies',
  mopit: 'Ministry of Physical Infrastructure and Transport',
  mowcsc: 'Ministry of Women, Children, Gender and Sexual Minorities, and Social Security',
  opmcm: 'Office of the Prime Minister and Council of Ministers',
  tourism: 'Ministry of Culture, Tourism and Civil Aviation',
  wecs: 'Water and Energy Commission Secretariat',
  oag: 'Office of the Auditor General',
  npc: 'National Planning Commission',
  nrb: 'Nepal Rastra Bank',
  mof: 'Ministry of Finance',
  nso: 'National Statistics Office',
} satisfies Record<keyof typeof origins, string>;
