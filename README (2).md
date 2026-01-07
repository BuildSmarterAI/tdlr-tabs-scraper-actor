# TDLR TABS Scraper Actor

Scrapes detailed project data from individual Texas TDLR TABS project pages.

## Overview

This actor uses CheerioCrawler for high-speed HTML parsing of TDLR project Print pages. It extracts comprehensive project details including:

- Project metadata (name, dates, costs, status)
- Location address and county
- Owner information
- Design Firm (if assigned)
- RAS (Registered Accessibility Specialist) details
- Tenant information (if assigned)
- Filer/Contact information

## Input

```json
{
  "projectNumbers": ["TABS2026008685", "TABS2026008686"],
  "maxConcurrency": 10,
  "retries": 3,
  "webhookUrl": "https://your-webhook-url.com/endpoint",
  "webhookPayload": {
    "scrapeRunId": "uuid-here",
    "userId": "user-uuid-here"
  }
}
```

### Input Parameters

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `projectNumbers` | array | Yes | - | Array of TDLR project numbers to scrape |
| `maxConcurrency` | integer | No | 10 | Maximum parallel requests (1-50) |
| `retries` | integer | No | 3 | Retry count on failure (0-10) |
| `webhookUrl` | string | No | - | URL to POST results when complete |
| `webhookPayload` | object | No | - | Additional data to include in webhook |

## Output

Each scraped project is stored in the dataset with this structure:

```json
{
  "project_no": "TABS2026008685",
  "project_name": "Tacos San Francisco",
  "facility_name": "Feldman's Real Estate",
  "registration_date": "2025-12-20",
  "start_date": "2026-01-15",
  "completion_date": "2026-06-30",
  "estimated_cost": 120000,
  "work_type": "Renovation/Alteration",
  "funding_type": "Private",
  "scope_of_work": "Interior renovation of commercial space",
  "square_footage": 3054,
  "status": "Project Registered",
  "location": {
    "line1": "123 Main Street",
    "line2": "Suite 100",
    "city": "Brownsville",
    "state": "TX",
    "postal_code": "78520",
    "county": "Cameron"
  },
  "filer": {
    "name": "",
    "contact_name": "John Smith"
  },
  "owner": {
    "name": "Feldman's Real Estate LLC",
    "address": {
      "line1": "456 Business Blvd",
      "line2": "",
      "city": "Brownsville",
      "state": "TX",
      "postal_code": "78521"
    },
    "phone": "(956) 555-1234",
    "contact_name": "Maria Garcia"
  },
  "ras": {
    "name": "ABC Accessibility Services",
    "ras_number": "RAS-12345",
    "address": {
      "line1": "789 Professional Dr",
      "line2": "",
      "city": "McAllen",
      "state": "TX",
      "postal_code": "78501"
    },
    "phone": "(956) 555-5678"
  },
  "tenant": null,
  "design_firm": {
    "name": "XYZ Architecture",
    "address": {
      "line1": "321 Design Ave",
      "line2": "",
      "city": "Harlingen",
      "state": "TX",
      "postal_code": "78550"
    },
    "phone": "(956) 555-9012",
    "contact_name": "David Lee"
  },
  "source_url": "https://www.tdlr.texas.gov/TABS/Search/Print/TABS2026008685",
  "scraped_at": "2025-01-05T10:30:00.000Z"
}
```

## Webhook Payload

When `webhookUrl` is provided, the actor sends a POST request on completion:

```json
{
  "scrapeRunId": "from-webhookPayload",
  "userId": "from-webhookPayload",
  "type": "scrape",
  "items": [...scraped projects...],
  "errors": [...failed projects...] // Only if there were errors
}
```

## Key-Value Store Outputs

- `RUN_SUMMARY`: Statistics about the run
- `ERRORS`: Array of failed project scrapes (if any)

## Deployment

1. Install Apify CLI: `npm install -g apify-cli`
2. Navigate to this directory: `cd apify-actors/tdlr-tabs-scraper`
3. Login to Apify: `apify login`
4. Push the actor: `apify push`

## Integration

This actor is designed to work with:
- **tdlr-tabs-discovery**: Discovers project numbers to scrape
- **apify-tdlr-scrape**: Edge function that triggers this actor
- **apify-webhook**: Edge function that processes results

## URL Strategy

The actor uses the Print page URL format for best parsing:
```
https://www.tdlr.texas.gov/TABS/Search/Print/{PROJECT_NO}
```

This page has a clean, consistent HTML structure that's easier to parse than the interactive project detail pages.

## Error Handling

- Failed requests are retried based on the `retries` setting
- All errors are logged and stored in the `ERRORS` key-value store
- Errors are included in the webhook payload for downstream processing
- The actor continues processing other projects even if some fail
