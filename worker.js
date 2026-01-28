--0eb20408ce2f2ac6920f1be4296c24e76d40ec5495c8f4c7889dde298dcd
Content-Disposition: form-data; name="index.js"

var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.js
var src_default = {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return corsResponse(null, 204);
    }
    if (request.method !== "POST") {
      return corsResponse(JSON.stringify({ error: "Method Not Allowed" }), 405);
    }
    if (!env.HUBSPOT_TOKEN) {
      return corsResponse(JSON.stringify({ error: "Missing HUBSPOT_TOKEN" }), 500);
    }
    if (!env.LUSHA_API_KEY) {
      return corsResponse(JSON.stringify({ error: "Missing LUSHA_API_KEY" }), 500);
    }
    let payload;
    try {
      payload = await request.json();
    } catch {
      return corsResponse(JSON.stringify({ error: "Invalid JSON body" }), 400);
    }
    const records = Array.isArray(payload) ? payload : [payload];
    const results = [];
    for (const record of records) {
      try {
        const result = await processRecord(record, env);
        results.push(result);
      } catch (e) {
        results.push({
          success: false,
          error: e.message || String(e),
          record: {
            hubspotContactId: record.hubspotContactId,
            linkedinUrl: record.linkedinUrl
          }
        });
      }
    }
    const successCount = results.filter((r) => r.success).length;
    const failCount = results.filter((r) => !r.success).length;
    return corsResponse(
      JSON.stringify({
        ok: true,
        processed: results.length,
        success: successCount,
        failed: failCount,
        results
      }),
      200
    );
  }
};
function corsResponse(body, status) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    }
  });
}
__name(corsResponse, "corsResponse");
async function processRecord(record, env) {
  const hubspotContactId = trimStr(record.hubspotContactId);
  const linkedinUrl = trimStr(record.linkedinUrl);
  const firstName = trimStr(record.firstName);
  const lastName = trimStr(record.lastName);
  const companyName = trimStr(record.companyName);
  const companyDomain = trimStr(record.companyDomain);
  const skipCreate = record.skipCreate === true;
  if (!hubspotContactId && !linkedinUrl) {
    throw new Error("Must provide either hubspotContactId or linkedinUrl");
  }
  let contactId = hubspotContactId;
  let existingContact = null;
  let contactAction = null;
  if (hubspotContactId) {
    const contactResult = await hsGetContact(env, hubspotContactId);
    if (!contactResult.ok) {
      throw new Error(`Contact ${hubspotContactId} not found in HubSpot`);
    }
    existingContact = contactResult.data;
    contactAction = "found_by_id";
  } else if (linkedinUrl) {
    const searchResult = await findContactByLinkedIn(env, linkedinUrl);
    if (searchResult) {
      contactId = searchResult.id;
      existingContact = searchResult;
      contactAction = "found_by_linkedin";
    } else {
      const nameSearchResult = await findContactByName(env, firstName, lastName, companyName);
      if (nameSearchResult) {
        contactId = nameSearchResult.id;
        existingContact = nameSearchResult;
        contactAction = "found_by_name";
        const cleanUrl = cleanLinkedInProfileUrl(linkedinUrl);
        await hsPatchContact(env, contactId, { hublead_linkedin_profile_url: cleanUrl });
      } else if (skipCreate) {
        contactAction = "not_found_skipped";
      } else {
        const createResult = await createContact(env, {
          linkedinUrl,
          firstName,
          lastName,
          companyName
        });
        contactId = createResult.id;
        existingContact = createResult;
        contactAction = "created";
      }
    }
  }
  let companyId = null;
  let companyAction = null;
  if ((companyDomain || companyName) && !skipCreate) {
    const companyResult = await findOrCreateCompany(env, {
      domain: companyDomain,
      name: companyName
    });
    companyId = companyResult.id;
    companyAction = companyResult.action;
    if (companyId && contactId) {
      await associateContactToCompany(env, contactId, companyId);
    }
  }
  const lushaLinkedInUrl = linkedinUrl || existingContact?.properties?.hublead_linkedin_profile_url || existingContact?.properties?.hs_linkedinid;
  if (!lushaLinkedInUrl) {
    throw new Error("No LinkedIn URL available for Lusha lookup");
  }
  const existingPhone = existingContact?.properties?.phone || "";
  const existingMobile = existingContact?.properties?.mobilephone || "";
  if (existingPhone || existingMobile) {
    return {
      success: true,
      contact: { id: contactId, action: contactAction },
      company: companyId ? { id: companyId, action: companyAction } : null,
      message: "Contact already has phone data - skipped Lusha to save credits",
      phoneProperties: {
        phone: existingPhone,
        mobilephone: existingMobile
      },
      skippedLusha: true,
      hubspotPatched: false
    };
  }
  const lushaResult = await callLushaApi(env, {
    linkedinUrl: lushaLinkedInUrl,
    firstName: firstName || existingContact?.properties?.firstname,
    lastName: lastName || existingContact?.properties?.lastname,
    companyName: companyName || existingContact?.properties?.company,
    companyDomain
  });
  const phoneProperties = mapLushaPhoneToHubSpot(lushaResult);
  if (Object.keys(phoneProperties).length === 0) {
    return {
      success: true,
      contact: { id: contactId, action: contactAction },
      company: companyId ? { id: companyId, action: companyAction } : null,
      message: "No phone numbers found in Lusha",
      phoneProperties: {},
      lushaResponse: lushaResult
    };
  }
  let hubspotPatchError = null;
  let hubspotPatched = false;
  if (contactId) {
    const patchResult = await hsPatchContact(env, contactId, phoneProperties);
    if (patchResult.ok) {
      hubspotPatched = true;
    } else {
      hubspotPatchError = patchResult.rawText;
    }
  }
  return {
    success: true,
    contact: { id: contactId, action: contactAction },
    company: companyId ? { id: companyId, action: companyAction } : null,
    phoneProperties,
    hubspotPatched,
    hubspotPatchError,
    lushaResponse: lushaResult
  };
}
__name(processRecord, "processRecord");
async function hsGetContact(env, contactId) {
  return hsFetch(`/crm/v3/objects/contacts/${contactId}`, env, {
    method: "GET",
    params: {
      properties: "firstname,lastname,email,phone,hublead_linkedin_profile_url,hs_linkedinid,company"
    }
  });
}
__name(hsGetContact, "hsGetContact");
async function findContactByLinkedIn(env, linkedinUrl) {
  const slug = extractLinkedInSlug(linkedinUrl);
  if (!slug) {
    return null;
  }
  const searchResult = await hsFetch("/crm/v3/objects/contacts/search", env, {
    method: "POST",
    json: {
      filterGroups: [{
        filters: [{
          propertyName: "hublead_linkedin_profile_url",
          operator: "CONTAINS_TOKEN",
          value: slug
        }]
      }],
      properties: ["firstname", "lastname", "email", "phone", "hublead_linkedin_profile_url", "company"],
      limit: 1
    }
  });
  if (searchResult.ok && searchResult.data?.total > 0) {
    return searchResult.data.results[0];
  }
  return null;
}
__name(findContactByLinkedIn, "findContactByLinkedIn");
function extractLinkedInSlug(url) {
  if (!url || typeof url !== "string")
    return null;
  const match = url.match(/linkedin\.com\/in\/([^\/\?\#]+)/i);
  return match ? match[1] : null;
}
__name(extractLinkedInSlug, "extractLinkedInSlug");
async function findContactByName(env, firstName, lastName, companyName) {
  if (!firstName || !lastName) {
    return null;
  }
  const filters = [
    { propertyName: "firstname", operator: "EQ", value: firstName },
    { propertyName: "lastname", operator: "EQ", value: lastName }
  ];
  if (companyName) {
    const companyFirstWord = companyName.split(/\s+/)[0];
    filters.push({
      propertyName: "company",
      operator: "CONTAINS_TOKEN",
      value: companyFirstWord
    });
  }
  const searchResult = await hsFetch("/crm/v3/objects/contacts/search", env, {
    method: "POST",
    json: {
      filterGroups: [{ filters }],
      properties: ["firstname", "lastname", "email", "phone", "mobilephone", "hublead_linkedin_profile_url", "company"],
      limit: 5
    }
  });
  if (searchResult.ok && searchResult.data?.total > 0) {
    return searchResult.data.results[0];
  }
  return null;
}
__name(findContactByName, "findContactByName");
async function createContact(env, { linkedinUrl, firstName, lastName, companyName }) {
  const properties = {
    hublead_linkedin_profile_url: cleanLinkedInProfileUrl(linkedinUrl)
  };
  if (firstName)
    properties.firstname = firstName;
  if (lastName)
    properties.lastname = lastName;
  if (companyName)
    properties.company = companyName;
  const result = await hsFetch("/crm/v3/objects/contacts", env, {
    method: "POST",
    json: { properties }
  });
  if (!result.ok) {
    throw new Error(`Failed to create contact: ${result.rawText}`);
  }
  return result.data;
}
__name(createContact, "createContact");
async function hsPatchContact(env, contactId, properties) {
  return hsFetch(`/crm/v3/objects/contacts/${contactId}`, env, {
    method: "PATCH",
    json: { properties }
  });
}
__name(hsPatchContact, "hsPatchContact");
async function findOrCreateCompany(env, { domain, name }) {
  if (domain) {
    const canonicalDomain = canonicaliseDomain(domain);
    const domainSearch = await hsFetch("/crm/v3/objects/companies/search", env, {
      method: "POST",
      json: {
        filterGroups: [{
          filters: [{
            propertyName: "domain",
            operator: "EQ",
            value: canonicalDomain
          }]
        }],
        properties: ["domain", "name"],
        limit: 1
      }
    });
    if (domainSearch.ok && domainSearch.data?.total > 0) {
      return { id: domainSearch.data.results[0].id, action: "found_by_domain" };
    }
  }
  if (name) {
    const nameSearch = await hsFetch("/crm/v3/objects/companies/search", env, {
      method: "POST",
      json: {
        filterGroups: [{
          filters: [{
            propertyName: "name",
            operator: "EQ",
            value: name
          }]
        }],
        properties: ["domain", "name"],
        limit: 1
      }
    });
    if (nameSearch.ok && nameSearch.data?.total > 0) {
      return { id: nameSearch.data.results[0].id, action: "found_by_name" };
    }
  }
  const companyProperties = {};
  if (domain)
    companyProperties.domain = canonicaliseDomain(domain);
  if (name)
    companyProperties.name = name;
  if (Object.keys(companyProperties).length === 0) {
    return { id: null, action: "skipped_no_data" };
  }
  const createResult = await hsFetch("/crm/v3/objects/companies", env, {
    method: "POST",
    json: { properties: companyProperties }
  });
  if (!createResult.ok) {
    throw new Error(`Failed to create company: ${createResult.rawText}`);
  }
  return { id: createResult.data.id, action: "created" };
}
__name(findOrCreateCompany, "findOrCreateCompany");
async function associateContactToCompany(env, contactId, companyId) {
  const result = await hsFetch(
    `/crm/v4/objects/contacts/${contactId}/associations/companies/${companyId}`,
    env,
    {
      method: "PUT",
      json: [{
        associationCategory: "HUBSPOT_DEFINED",
        associationTypeId: 1
      }]
    }
  );
  if (!result.ok && result.status !== 409) {
    console.log(`Association warning: ${result.rawText}`);
  }
  return result;
}
__name(associateContactToCompany, "associateContactToCompany");
async function hsFetch(path, env, { method = "GET", json, params } = {}) {
  let url = "https://api.hubapi.com" + path;
  if (params) {
    const searchParams = new URLSearchParams(params);
    url += "?" + searchParams.toString();
  }
  const res = await fetch(url, {
    method,
    headers: {
      authorization: "Bearer " + env.HUBSPOT_TOKEN,
      "content-type": "application/json"
    },
    body: json ? JSON.stringify(json) : void 0
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { ok: res.ok, status: res.status, data, rawText: text };
}
__name(hsFetch, "hsFetch");
async function callLushaApi(env, { linkedinUrl, firstName, lastName, companyName, companyDomain, email }) {
  const params = new URLSearchParams();
  if (linkedinUrl) {
    params.set("linkedinUrl", linkedinUrl);
  }
  if (email) {
    params.set("email", email);
  }
  if (firstName) {
    params.set("firstName", firstName);
  }
  if (lastName) {
    params.set("lastName", lastName);
  }
  if (companyName) {
    params.set("companyName", companyName);
  }
  if (companyDomain) {
    params.set("companyDomain", companyDomain);
  }
  params.set("revealPhones", "true");
  const url = `https://api.lusha.com/v2/person?${params.toString()}`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      "api_key": env.LUSHA_API_KEY,
      "Content-Type": "application/json"
    }
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { rawText: text };
  }
  if (!res.ok) {
    throw new Error(`Lusha API error (${res.status}): ${text}`);
  }
  return data;
}
__name(callLushaApi, "callLushaApi");
function mapLushaPhoneToHubSpot(lushaData) {
  const props = {};
  if (!lushaData)
    return props;
  const phoneNumbers = lushaData?.contact?.data?.phoneNumbers || lushaData?.data?.phoneNumbers || lushaData?.phoneNumbers || [];
  if (phoneNumbers.length > 0) {
    const primaryPhone = phoneNumbers[0];
    if (primaryPhone?.number) {
      props.phone = primaryPhone.number;
    }
    if (phoneNumbers.length > 1 && phoneNumbers[1]?.number) {
      props.mobilephone = phoneNumbers[1].number;
    }
  }
  return props;
}
__name(mapLushaPhoneToHubSpot, "mapLushaPhoneToHubSpot");
function cleanLinkedInProfileUrl(u) {
  if (!u || typeof u !== "string")
    return "";
  try {
    const url = new URL(u);
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return u.trim().replace(/\/+$/, "");
  }
}
__name(cleanLinkedInProfileUrl, "cleanLinkedInProfileUrl");
function canonicaliseDomain(domain) {
  if (!domain || typeof domain !== "string")
    return null;
  let d = domain.toLowerCase().trim();
  if (d.startsWith("www.")) {
    d = d.slice(4);
  }
  return d || null;
}
__name(canonicaliseDomain, "canonicaliseDomain");
function trimStr(val) {
  if (val === null || val === void 0)
    return null;
  if (typeof val !== "string")
    return val;
  const trimmed = val.trim();
  return trimmed || null;
}
__name(trimStr, "trimStr");
export {
  src_default as default
};
//# sourceMappingURL=index.js.map

--0eb20408ce2f2ac6920f1be4296c24e76d40ec5495c8f4c7889dde298dcd--
