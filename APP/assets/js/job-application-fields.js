// Field names belong to the unmodified eight-page PLD AcroForm template.
export const TEMPLATE_FILE = 'job_employment_application.pdf';
export const TEMPLATE_VERSION = 'pld-job-application-2026-09-22';
export const APPLICANT_SIGNATURES = Object.freeze(['Signature Field 1', 'Signature Field 3']);
export const HR_FIELDS = new Set(['Signature Field 2', 'Text Field 1015']);
export const APPLICANT_NAME_FIELDS = Object.freeze({last:'Text Field 1', first:'Text Field 2', email:'Text Field 15'});
export const INITIAL_FIELDS = Array.from({length: 9}, (_, i) => `Text Field ${113+i}`);
export const EXTRA_REQUIRED_FIELDS = [APPLICANT_NAME_FIELDS.last, APPLICANT_NAME_FIELDS.first, APPLICANT_NAME_FIELDS.email, 'Text Field 1014', 'Text Field 1039'];
export const FIELD_LABELS = Object.freeze({
  'Text Field 1':'Last name','Text Field 2':'First name','Text Field 3':'Middle name','Text Field 4':'Position desired','Text Field 5':'Second choice','Text Field 123':'Minimum salary desired','Text Field 6':'Current address, line 1','Text Field 7':'Current address, line 2','Text Field 8':'City','Text Field 9':'State','Text Field 10':'ZIP','Text Field 11':'Home phone area code','Text Field 12':'Home phone','Text Field 13':'Cell phone area code','Text Field 14':'Cell phone','Text Field 15':'Email address','Date 01':'Application date, month','Date 02':'Application date, day','Date 03':'Application date, year','Text Field 1014':'Date of applicant signature','Text Field 1039':'Date of background authorization signature','Signature Field 1':'Applicant signature (page 5)', 'Signature Field 3':'Background authorization signature (page 6)'
});
// Only mutually exclusive choices visible in the original document. Language bars
// and availability selections remain independent as printed.
export const EXCLUSIVE_GROUPS = [[10,11],[12,13],[16,17],[89,90],[91,92],[93,94],[95,96],[97,98],[18,19],[75,76],[20,21,22,23],[24,25,26,27],[28,29,30,31],[32,33,34,35],[36,37,38,39],[67,68],[69,70],[71,72],[87,88]].map(group=>group.map(i=>`Check Box ${i}`));
export const relatedChoices = name => EXCLUSIVE_GROUPS.find(group=>group.includes(name))?.filter(other=>other!==name) || [];
export const isFilled = value => value === true || (typeof value === 'string' && value.trim().length > 0);
export const getApplicantIdentity = fields=>({name:[fields[APPLICANT_NAME_FIELDS.first],fields[APPLICANT_NAME_FIELDS.last]].map(v=>String(v||'').trim()).filter(Boolean).join(' ').slice(0,160),email:String(fields[APPLICANT_NAME_FIELDS.email]||'').trim().toLowerCase().slice(0,254)});
export const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
