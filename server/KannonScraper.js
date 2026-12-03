// const axios = require("axios");
// const cheerio = require("cheerio");

// Simple extraction using regex (IPC, CrPC, Article, etc.)
// function extractLawKeywords(text) {
//   const matches = [];

//   const ipcMatches = text.match(/(?:section|sec\.?)\s*(\d+)\s*(?:of\s+IPC|IPC)?/gi);
//   if (ipcMatches) matches.push(...ipcMatches.map(m => m.trim()));

//   const crpcMatches = text.match(/(?:section|sec\.?)\s*(\d+)\s*(?:of\s+CrPC|CrPC)/gi);
//   if (crpcMatches) matches.push(...crpcMatches.map(m => m.trim()));

//   const articleMatches = text.match(/article\s*(\d+)/gi);
//   if (articleMatches) matches.push(...articleMatches.map(m => m.trim()));

//   return matches.length > 0 ? matches : [text]; // Always return array
// }

// async function scrapeKanoon(query) {
//   try {
//     const lawKeywords = extractLawKeywords(query); // always an array
//     const searchTerm = lawKeywords.join(" ");

//     const kanoonSearchURL = `https://www.indiankanoon.org/search/?formInput=${encodeURIComponent(searchTerm)}`;

//     const { data } = await axios.get(kanoonSearchURL, {
//       headers: {
//         "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
//       },
//     });

//     const $ = cheerio.load(data);
//     const firstLink = $("a").filter((i, el) => {
//       const href = $(el).attr("href");
//       return href && href.startsWith("/doc");
//     }).first();

//     if (!firstLink.length) return "❌ No Kanoon.org content found.";

//     const docLink = "https://www.indiankanoon.org" + firstLink.attr("href");

//     const { data: docData } = await axios.get(docLink, {
//       headers: {
//         "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
//       },
//     });

//     const $$ = cheerio.load(docData);
//     const content = $$("#docContent").text().trim();

//     const snippet = content.length > 1500 ? content.slice(0, 1500) + "..." : content;

//     return `📚 Here's something from Kanoon.org related to your query:\n\n${snippet}\n\n🔗 Source: ${docLink}`;
//   } catch (err) {
//     console.error("Kanoon scrape error:", err.message);
//     return "⚠️ Unable to fetch Kanoon.org results at the moment.";
//   }
// }

// module.exports = scrapeKanoon;





const axios = require("axios");
const cheerio = require("cheerio");

const KANOON_ORIGIN = "https://indiankanoon.org";
const REQUEST_TIMEOUT_MS = 12000;
const REQUEST_HEADERS = {
  // Kanoon may reject requests with Axios' default user agent.
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
};

// Simple extraction using regex (IPC, CrPC, Article, etc.)
function extractLawKeywords(text) {
  const matches = [];

  const ipcMatches = text.match(/(?:section|sec\.?)\s*(\d+)\s*(?:of\s+IPC|IPC)?/gi);
  if (ipcMatches) matches.push(...ipcMatches.map(m => m.trim()));

  const crpcMatches = text.match(/(?:section|sec\.?)\s*(\d+)\s*(?:of\s+CrPC|CrPC)/gi);
  if (crpcMatches) matches.push(...crpcMatches.map(m => m.trim()));

  const articleMatches = text.match(/article\s*(\d+)/gi);
  if (articleMatches) matches.push(...articleMatches.map(m => m.trim()));

  return matches.length > 0 ? matches : [text]; // Always return array
}

async function scrapeKanoon(query) {
  try {
    const lawKeywords = extractLawKeywords(query); // always an array
    const searchTerm = lawKeywords.join(" ");

    const kanoonSearchURL = `${KANOON_ORIGIN}/search/?formInput=${encodeURIComponent(searchTerm)}`;

    const { data } = await axios.get(kanoonSearchURL, {
      headers: REQUEST_HEADERS,
      timeout: REQUEST_TIMEOUT_MS,
      maxRedirects: 5,
    });

    const $ = cheerio.load(data);
    // Search results are under #search results; scanning every page link can
    // accidentally select a navigation or footer link instead of a judgment.
    const firstLink = $("#searchresults a[href^='/doc/'], .result a[href^='/doc/'], a[href^='/doc/']")
      .filter((i, el) => $(el).text().trim().length > 0)
      .first();

    if (!firstLink.length) return "No matching Indian Kanoon result was found.";

    const docLink = new URL(firstLink.attr("href"), KANOON_ORIGIN).toString();

    const { data: docData } = await axios.get(docLink, {
      headers: REQUEST_HEADERS,
      timeout: REQUEST_TIMEOUT_MS,
      maxRedirects: 5,
    });

    const $$ = cheerio.load(docData);
    const content = $$("#docContent").text().replace(/\s+/g, " ").trim();
    if (!content) return `A matching Indian Kanoon document was found, but its text could not be read.\n\nSource: ${docLink}`;

    const snippet = content.length > 1500 ? content.slice(0, 1500) + "..." : content;

    return `📚 Here's something from Kanoon.org related to your query:\n\n${snippet}\n\n🔗 Source: ${docLink}`;
  } catch (err) {
    console.error("Kanoon scrape error:", err.code || err.response?.status || err.message);
    if (err.code === "ECONNABORTED" || err.code === "ETIMEDOUT") {
      return "Indian Kanoon took too long to respond. Please try again shortly.";
    }
    if (err.response?.status === 403 || err.response?.status === 429) {
      return "Indian Kanoon is temporarily limiting automated requests. Please open the search directly: " +
        `https://indiankanoon.org/search/?formInput=${encodeURIComponent("" + query)}`;
    }
    return "Indian Kanoon could not be reached right now. Please try again shortly.";
  }
}

module.exports = scrapeKanoon;

