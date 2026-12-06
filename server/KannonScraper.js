const axios = require('axios');
const cheerio = require('cheerio');

const KANOON_ORIGIN = 'https://indiankanoon.org';
const REQUEST_TIMEOUT_MS = 10000;
const REQUEST_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
};

function makeSearchUrl(query) {
  return `${KANOON_ORIGIN}/search/?formInput=${encodeURIComponent(query)}`;
}

function extractSearchResults(html) {
  const $ = cheerio.load(html);
  const seen = new Set();
  const results = [];

  // Indian Kanoon has used more than one result wrapper; include likely
  // containers but retain a document-link fallback for markup changes.
  $('a[href^="/doc/"]').each((_, element) => {
    const anchor = $(element);
    const href = anchor.attr('href');
    const title = anchor.text().replace(/\s+/g, ' ').trim();
    if (!href || !title || title.length < 5) return;

    const url = new URL(href, KANOON_ORIGIN).toString();
    if (seen.has(url)) return;
    seen.add(url);

    const resultBlock = anchor.closest('.result, .docfragment, .searchresult, .result_title');
    const context = (resultBlock.length ? resultBlock : anchor.parent().parent())
      .text().replace(/\s+/g, ' ').trim();
    const snippet = context.startsWith(title) ? context.slice(title.length).trim() : context;
    results.push({
      title: title.slice(0, 240),
      url,
      snippet: snippet.slice(0, 600)
    });
  });
  return results.slice(0, 5);
}

async function scrapeKanoon(query) {
  const searchTerm = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const searchUrl = makeSearchUrl(searchTerm);
  if (!searchTerm) {
    return { status: 'empty_query', searchUrl, results: [] };
  }

  try {
    const { data } = await axios.get(searchUrl, {
      headers: REQUEST_HEADERS,
      timeout: REQUEST_TIMEOUT_MS,
      maxRedirects: 5,
      responseType: 'text'
    });
    const results = extractSearchResults(data);
    return {
      status: results.length ? 'ok' : 'no_results',
      searchUrl,
      results
    };
  } catch (error) {
    const code = error.code || error.response?.status || error.message;
    console.error('Indian Kanoon search failed:', code);
    const status = error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT'
      ? 'timeout'
      : [403, 429].includes(error.response?.status)
        ? 'rate_limited'
        : 'unavailable';
    return { status, searchUrl, results: [] };
  }
}

module.exports = scrapeKanoon;
