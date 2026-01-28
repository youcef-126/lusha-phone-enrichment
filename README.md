# lusha-phone-enrichment

Phone number enrichment service that uses Lusha API to find phone numbers for contacts and updates HubSpot.

## Purpose

Enriches HubSpot contacts with phone numbers using Lusha's person lookup API, with intelligent contact matching and creation.

## Features

- **Flexible Contact Lookup**: Accepts HubSpot ID or LinkedIn URL
- **Smart Contact Search**:
  1. LinkedIn URL match
  2. Name-based search
  3. Creates contact if not found (unless `skipCreate=true`)
- **Lusha API Integration**: Searches by LinkedIn, email, name, and company
- **Phone Number Mapping**:
  - Lusha `type: "work"` → HubSpot `phone`
  - Lusha `type: "mobile"` → HubSpot `mobilephone`
- **Credit Optimization**: Skips Lusha API call if contact already has phone data
- **Company Handling**: Creates/updates companies and associations
- **CORS Enabled**: Supports cross-origin requests

## Quick Start

### Using HubSpot Contact ID

```bash
curl -X POST https://lusha-phone-enrichment.YOUR-SUBDOMAIN.workers.dev/ \
  -H "Content-Type: application/json" \
  -d '{
    "hubspot_contact_id": "123456"
  }'
```

### Using LinkedIn URL

```bash
curl -X POST https://lusha-phone-enrichment.YOUR-SUBDOMAIN.workers.dev/ \
  -H "Content-Type: application/json" \
  -d '{
    "hublead_linkedin_profile_url": "https://linkedin.com/in/johndoe",
    "firstname": "John",
    "lastname": "Doe",
    "email": "john@example.com",
    "company": "Example Corp"
  }'
```

### Response

```json
{
  "success": true,
  "hubspotContactId": "123456",
  "phones": [
    {
      "phone_number": "+1-555-123-4567",
      "type": "work",
      "country": "US"
    }
  ],
  "message": "Phone numbers found and updated in HubSpot"
}
```

## Endpoints

### `POST /`
Enriches contact with phone numbers from Lusha.

**Request Body**: JSON object with one of:
- `hubspot_contact_id` - Existing HubSpot contact ID
- `hublead_linkedin_profile_url` - LinkedIn URL (will search/create contact)

**Optional Fields**:
- `firstname`, `lastname`, `email` - Used for contact creation/search
- `company` - Company name for association
- `jobtitle` - Job title
- `skipCreate` - Set to `true` to prevent contact creation

**Response**: JSON with enrichment status and phone numbers

### `OPTIONS /`
CORS preflight handler.

## Environment Variables

### Required

- `HUBSPOT_TOKEN` - HubSpot Private App Token
- `LUSHA_API_KEY` - Lusha API key for person lookup

### Configuration

```bash
npx wrangler secret put HUBSPOT_TOKEN
npx wrangler secret put LUSHA_API_KEY
```

## Lusha API

### Person Lookup Endpoint

The worker calls Lusha's Person API v2:
```
POST https://api.lusha.com/person
```

### Request Parameters

- `properties.emailAddress` - Contact email
- `properties.fullName` - Full name
- `properties.company.name` - Company name
- `properties.linkedInUrl` - LinkedIn profile URL

### Response Mapping

Lusha returns phone numbers with type and country:
```json
{
  "phoneNumbers": [
    {
      "phone_number": "+1-555-123-4567",
      "type": "work",
      "country": "US"
    }
  ]
}
```

## Contact Search Strategy

1. **By HubSpot ID**: Direct lookup if `hubspot_contact_id` provided
2. **By LinkedIn URL**: Normalized URL search
3. **By Name**: CONTAINS_TOKEN search on first + last name
4. **Create Contact**: If not found and `skipCreate != true`

## Phone Number Handling

The worker updates HubSpot with:
- **Primary Phone**: First "work" type number → `phone` property
- **Mobile Phone**: First "mobile" type number → `mobilephone` property

## Credit Optimization

To save Lusha credits, the worker:
1. Checks if contact already has `phone` or `mobilephone` values
2. Skips Lusha API call if phone data exists
3. Returns early with success message

## Company Association

If company name is provided:
1. Searches for existing company by name
2. Creates company if not found
3. Associates contact to company using HubSpot v4 API

## Deployment

1. Navigate to worker directory:
```bash
cd lusha-phone-enrichment
```

2. Configure secrets:
```bash
npx wrangler secret put HUBSPOT_TOKEN
npx wrangler secret put LUSHA_API_KEY
```

3. Deploy to Cloudflare Workers:
```bash
npx wrangler deploy
```

## Dashboard Link

Access your worker in the Cloudflare dashboard:
```
https://dash.cloudflare.com/?to=/:account/workers/services/view/lusha-phone-enrichment
```

## External Services

- **HubSpot CRM API v3**: Contact and company operations
- **HubSpot CRM API v4**: Contact-to-company associations
- **Lusha API v2**: Person lookup and phone enrichment

## Error Handling

The worker handles:
- Missing required fields (returns 400)
- Contact not found (creates new contact unless `skipCreate=true`)
- Lusha API errors (returns detailed error messages)
- Phone numbers not found (returns success with empty phones array)
- HubSpot API errors (returns 502 with error details)

## GitHub Sync

This worker is NOT automatically synced with GitHub. To update the code in version control:

1. Make changes locally in `/Users/joe/work/cloudflare-workers/lusha-phone-enrichment/`
2. Test the worker
3. Manually commit and push changes to GitHub
4. Deploy to Cloudflare using `npx wrangler deploy`

## Development

### Testing Locally

```bash
npx wrangler dev
```

Then trigger via:
```bash
curl -X POST http://localhost:8787/ \
  -H "Content-Type: application/json" \
  -d '{"hubspot_contact_id":"123456"}'
```

### Viewing Logs

```bash
npx wrangler tail
```

## Use Cases

### Enrich Existing Contacts
Pass HubSpot contact ID to enrich existing contacts:
```json
{
  "hubspot_contact_id": "123456"
}
```

### Create and Enrich New Contacts
Pass LinkedIn URL and basic info to create and enrich:
```json
{
  "hublead_linkedin_profile_url": "https://linkedin.com/in/johndoe",
  "firstname": "John",
  "lastname": "Doe",
  "email": "john@example.com"
}
```

### Search-Only Mode
Prevent contact creation with `skipCreate`:
```json
{
  "hublead_linkedin_profile_url": "https://linkedin.com/in/johndoe",
  "skipCreate": true
}
```

## Notes

- Lusha credits are consumed per API call
- Worker skips Lusha call if phone data already exists
- LinkedIn URLs are normalized for consistent matching
- Company associations use HubSpot v4 API (more reliable)
- CORS is enabled for web application integrations

## Lusha API Rate Limits

Check Lusha documentation for current rate limits. The worker does not implement client-side rate limiting.

## TODO

- [ ] Add retry logic for Lusha API rate limits
- [ ] Implement batch enrichment for multiple contacts
- [ ] Add webhook signature verification
- [ ] Support additional phone number types
- [ ] Add structured logging
