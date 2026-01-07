import { Actor } from 'apify';
import { CheerioCrawler, log } from 'crawlee';
import type { CheerioAPI } from 'cheerio';

interface Input {
  projectNumbers: string[];
  maxConcurrency?: number;
  retries?: number;
  webhookUrl?: string;
  webhookPayload?: Record<string, any>;
}

interface Address {
  line1: string;
  line2: string;
  city: string;
  state: string;
  postal_code: string;
}

interface Party {
  name: string;
  address: Address | null;
  phone: string;
  contact_name: string;
}

interface RasParty {
  name: string;
  ras_number: string;
  address: Address | null;
  phone: string;
}

interface ScrapedProject {
  project_no: string;
  project_name: string;
  facility_name: string;
  registration_date: string;
  start_date: string;
  completion_date: string;
  estimated_cost: number | null;
  work_type: string;
  funding_type: string;
  scope_of_work: string;
  square_footage: number | null;
  status: string;
  location: Address & { county: string };
  filer: { name: string; contact_name: string };
  owner: Party;
  ras: RasParty;
  tenant: Party | null;
  design_firm: Party | null;
  source_url: string;
  scraped_at: string;
}

interface ErrorRecord {
  project_no: string;
  error: string;
  url: string;
}

// Parse currency string to number
function parseCost(text: string): number | null {
  if (!text) return null;
  const cleaned = text.replace(/[$,]/g, '').trim();
  const num = parseFloat(cleaned);
  return isNaN(num) ? null : num;
}

// Parse square footage string to number
function parseSquareFootage(text: string): number | null {
  if (!text) return null;
  const match = text.match(/([\d,]+)/);
  if (!match) return null;
  const num = parseInt(match[1].replace(/,/g, ''), 10);
  return isNaN(num) ? null : num;
}

// Parse date from MM/DD/YYYY to YYYY-MM-DD
function parseDate(text: string): string {
  if (!text) return '';
  const match = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!match) return text.trim();
  const [, month, day, year] = match;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

// Check if text indicates "Not Assigned"
function isNotAssigned(text: string): boolean {
  return !text || text.toLowerCase().includes('not assigned') || text.trim() === '';
}

// Parse address from multi-line text
function parseAddress(text: string): Address {
  const lines = text.split('\n').map(l => l.trim()).filter(l => l);
  
  const result: Address = {
    line1: '',
    line2: '',
    city: '',
    state: '',
    postal_code: ''
  };
  
  if (lines.length === 0) return result;
  
  // Last line is typically "City, State ZIP"
  const lastLine = lines[lines.length - 1];
  const cityStateZipMatch = lastLine.match(/^(.+?),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/);
  
  if (cityStateZipMatch) {
    result.city = cityStateZipMatch[1].trim();
    result.state = cityStateZipMatch[2];
    result.postal_code = cityStateZipMatch[3];
    
    // Everything before the last line is the street address
    if (lines.length > 1) {
      result.line1 = lines[0];
      if (lines.length > 2) {
        result.line2 = lines.slice(1, -1).join(', ');
      }
    }
  } else {
    // Fallback: just use first line as address
    result.line1 = lines.join(', ');
  }
  
  return result;
}

// Extract text from a dt/dd pair in a dl-horizontal
function getDlValue($: CheerioAPI, container: any, label: string): string {
  const dt = container.find('dt').filter((_: number, el: any) => {
    return $(el).text().toLowerCase().includes(label.toLowerCase());
  });
  
  if (dt.length === 0) return '';
  
  const dd = dt.next('dd');
  return dd.text().trim();
}

// Parse a party section (Owner, Tenant, Design Firm)
function parsePartySection($: CheerioAPI, selector: string): Party | null {
  const section = $(selector);
  if (section.length === 0) return null;
  
  const name = getDlValue($, section, 'name');
  if (isNotAssigned(name)) return null;
  
  // Get address - look for the dd after "Address" dt
  const addressDt = section.find('dt').filter((_: number, el: any) => 
    $(el).text().toLowerCase().includes('address')
  );
  const addressText = addressDt.next('dd').text().trim();
  
  return {
    name,
    address: parseAddress(addressText),
    phone: getDlValue($, section, 'phone'),
    contact_name: getDlValue($, section, 'contact')
  };
}

// Parse the RAS section (has RAS # field)
function parseRasSection($: CheerioAPI, selector: string): RasParty {
  const section = $(selector);
  
  const name = getDlValue($, section, 'name');
  const rasNumber = getDlValue($, section, 'ras #') || getDlValue($, section, 'ras number');
  
  const addressDt = section.find('dt').filter((_: number, el: any) => 
    $(el).text().toLowerCase().includes('address')
  );
  const addressText = addressDt.next('dd').text().trim();
  
  return {
    name,
    ras_number: rasNumber,
    address: parseAddress(addressText),
    phone: getDlValue($, section, 'phone')
  };
}

// Parse the filer/contact section
function parseFilerSection($: CheerioAPI, selector: string): { name: string; contact_name: string } {
  const section = $(selector);
  const contactName = getDlValue($, section, 'contact name') || getDlValue($, section, 'name');
  
  return {
    name: '',
    contact_name: contactName
  };
}

await Actor.init();

const input = await Actor.getInput<Input>();

if (!input?.projectNumbers || input.projectNumbers.length === 0) {
  throw new Error('projectNumbers array is required and must not be empty');
}

const { 
  projectNumbers, 
  maxConcurrency = 10, 
  retries = 3,
  webhookUrl, 
  webhookPayload 
} = input;

log.info('Starting TDLR scraper', { 
  projectCount: projectNumbers.length,
  maxConcurrency,
  retries
});

const results: ScrapedProject[] = [];
const errors: ErrorRecord[] = [];

const crawler = new CheerioCrawler({
  maxConcurrency,
  maxRequestRetries: retries,
  requestHandlerTimeoutSecs: 60,
  
  async requestHandler({ request, $, log: reqLog }) {
    const projectNo = request.userData.projectNo as string;
    reqLog.info(`Scraping project: ${projectNo}`);
    
    // Check if we got a valid page
    const pageTitle = $('title').text();
    if (pageTitle.includes('Error') || pageTitle.includes('Not Found')) {
      throw new Error(`Page not found for project ${projectNo}`);
    }
    
    // Parse header section
    const headerText = $('.project-details-header').text();
    const regDateMatch = headerText.match(/Registration Date:\s*(\d{1,2}\/\d{1,2}\/\d{4})/);
    const registrationDate = regDateMatch ? parseDate(regDateMatch[1]) : '';
    
    // Parse PROJECT section
    const projectSection = $('.project-details-project');
    const projectName = getDlValue($, projectSection, 'project name');
    const facilityName = getDlValue($, projectSection, 'facility name');
    const workType = getDlValue($, projectSection, 'work type');
    const fundingType = getDlValue($, projectSection, 'funds') || getDlValue($, projectSection, 'funding');
    const scopeOfWork = getDlValue($, projectSection, 'scope');
    const status = getDlValue($, projectSection, 'status');
    
    const costText = getDlValue($, projectSection, 'cost') || getDlValue($, projectSection, 'estimated cost');
    const sqftText = getDlValue($, projectSection, 'square footage') || getDlValue($, projectSection, 'sq ft');
    const startDateText = getDlValue($, projectSection, 'start date') || getDlValue($, projectSection, 'project start');
    const completionDateText = getDlValue($, projectSection, 'completion') || getDlValue($, projectSection, 'end date');
    
    // Parse location address
    const addressDt = projectSection.find('dt').filter((_: number, el: any) => {
      const text = $(el).text().toLowerCase();
      return text.includes('address') && !text.includes('mailing');
    });
    const locationText = addressDt.next('dd').text().trim();
    const locationAddress = parseAddress(locationText);
    
    // Get county
    const county = getDlValue($, projectSection, 'county');
    
    // Parse party sections
    const owner = parsePartySection($, '.project-details-owner') || {
      name: '',
      address: null,
      phone: '',
      contact_name: ''
    };
    
    const ras = parseRasSection($, '.project-details-ras');
    const tenant = parsePartySection($, '.project-details-tenant');
    const designFirm = parsePartySection($, '.project-details-designer');
    const filer = parseFilerSection($, '.project-details-contact');
    
    const project: ScrapedProject = {
      project_no: projectNo,
      project_name: projectName,
      facility_name: facilityName,
      registration_date: registrationDate,
      start_date: parseDate(startDateText),
      completion_date: parseDate(completionDateText),
      estimated_cost: parseCost(costText),
      work_type: workType,
      funding_type: fundingType,
      scope_of_work: scopeOfWork,
      square_footage: parseSquareFootage(sqftText),
      status: status,
      location: {
        ...locationAddress,
        county
      },
      filer,
      owner,
      ras,
      tenant,
      design_firm: designFirm,
      source_url: request.url,
      scraped_at: new Date().toISOString()
    };
    
    results.push(project);
    reqLog.info(`Successfully scraped project ${projectNo}`);
  },
  
  async failedRequestHandler({ request, error }) {
    const projectNo = request.userData.projectNo as string;
    log.error(`Failed to scrape project ${projectNo}: ${error.message}`);
    
    errors.push({
      project_no: projectNo,
      error: error.message,
      url: request.url
    });
  }
});

// Build request list using Print page URLs (best structured data)
const requests = projectNumbers.map(projectNo => ({
  url: `https://www.tdlr.texas.gov/TABS/Search/Print/${projectNo}`,
  userData: { projectNo }
}));

await crawler.run(requests);

log.info('Scraping complete', {
  successful: results.length,
  failed: errors.length
});

// Store results in dataset
await Actor.pushData(results);

// Store errors separately
if (errors.length > 0) {
  await Actor.setValue('ERRORS', errors);
}

// Call webhook if configured
if (webhookUrl) {
  log.info(`Sending webhook to: ${webhookUrl}`);
  
  try {
    const webhookBody = {
      ...webhookPayload,
      type: 'scrape',
      items: results,
      errors: errors.length > 0 ? errors : undefined
    };
    
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(webhookBody)
    });
    
    if (!response.ok) {
      log.error(`Webhook failed with status: ${response.status}`);
    } else {
      log.info('Webhook sent successfully');
    }
  } catch (e) {
    log.error(`Webhook error: ${e}`);
  }
}

// Store run summary
await Actor.setValue('RUN_SUMMARY', {
  projectsRequested: projectNumbers.length,
  projectsScraped: results.length,
  errorCount: errors.length,
  completedAt: new Date().toISOString()
});

log.info('Actor finished successfully', {
  projectsScraped: results.length,
  errorCount: errors.length
});

await Actor.exit();
