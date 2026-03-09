import * as path from "node:path";
import axios from "axios";
import { JSDOM } from "jsdom";
import { convert } from "html-to-text";

import Entry from "../models/entry.js";
import Archive from "../models/archive.js";

const AXIOS_TIMEOUT = 30_000;

export async function scrapeSEP() {
  const stats = { succeeded: 0, failed: 0 };

  try {
    await fetchAndScrapeTOC(
      "https://plato.stanford.edu/contents.html",
      undefined,
      stats
    );
    await fetchAndScrapeArchives(
      "https://plato.stanford.edu/archives/",
      stats
    );
  } catch (error) {
    console.error(`Scrape run failed: ${error.message}`);
  }

  console.log(
    `Scrape complete. Succeeded: ${stats.succeeded}, Failed: ${stats.failed}`
  );
}

async function fetchAndScrapeTOC(url, archive, stats) {
  console.log(`Fetching and scrapping ${url}...`);
  const response = await axios(url, { timeout: AXIOS_TIMEOUT });

  const dom = new JSDOM(response.data);
  const content = dom.window.document.getElementById("content");
  const links = content ? Array.from(content.querySelectorAll("a")) : [];

  for (let i = 0; i < links.length; i++) {
    if (links[i].getAttribute("href")?.includes("entries/")) {
      try {
        // Scrape entry
        console.log(`Scraping entry: ${links[i].getAttribute("href")}`);
        const entry = await fetchAndScrapeEntry(
          links[i].getAttribute("href"),
          archive
        );
        console.log(
          `Scraped entry ${i + 1} of ${links.length}: ${entry.identifier}`
        );

        // Insert entry into the database
        console.log("Updating the database...");
        await Entry.findOneAndUpdate(
          { identifier: entry.identifier, archive: archive },
          entry,
          {
            upsert: true,
          }
        );
        console.log("Updated!");
        stats.succeeded++;
      } catch (error) {
        stats.failed++;
        console.error(
          `Failed to scrape entry ${i + 1} of ${links.length} (${links[i].getAttribute("href")}): ${error.message}`
        );
      }
    } else {
      console.log(`Link ${i + 1} isn't an entry. Skipping...`);
    }
  }
  console.log("Finished scraping SEP TOC!");
}

async function fetchAndScrapeArchives(url, stats) {
  console.log(`Fetching and scrapping ${url}...`);
  const response = await axios(url, { timeout: AXIOS_TIMEOUT });

  const dom = new JSDOM(response.data);
  const content = dom.window.document.getElementById("content");
  const links = content
    ? Array.from(content.querySelectorAll("#content > a"))
    : [];

  for (let i = 0; i < links.length; i++) {
    try {
      // Insert archive into the database
      const archive = {
        identifier: links[i].getAttribute("href").replaceAll("/", ""),
        title: links[i].textContent,
      };
      console.log("Updating the database...");
      await Archive.findOneAndUpdate(
        { identifier: archive.identifier },
        archive,
        {
          upsert: true,
        }
      );
      console.log("Updated!");

      await fetchAndScrapeTOC(
        `https://plato.stanford.edu/archives/${archive.identifier}/contents.html`,
        archive.identifier,
        stats
      );
    } catch (error) {
      stats.failed++;
      console.error(
        `Failed to scrape archive ${i + 1} of ${links.length} (${links[i].getAttribute("href")}): ${error.message}`
      );
    }
  }

  console.log(`Finished scraping ${url}!`);
}

async function fetchAndScrapeEntry(relativeURL, archive) {
  const absoluteURL = archive
    ? `https://plato.stanford.edu/archives/${archive}/${relativeURL}`
    : `https://plato.stanford.edu/${relativeURL}`;

  const entryResponse = await axios(absoluteURL, { timeout: AXIOS_TIMEOUT });
  const entryDocument = new JSDOM(entryResponse.data).window.document;

  const identifier = path.basename(relativeURL);

  const title = entryDocument
    .querySelector("meta[property='citation_title']")
    ?.getAttribute("content");

  const author = entryDocument
    .querySelector("meta[property='citation_author']")
    ?.getAttribute("content");

  const firstPublishedDate = entryDocument
    .querySelector("meta[name='DCTERMS.issued']")
    ?.getAttribute("content");

  const lastUpdatedDate = entryDocument
    .querySelector("meta[name='DCTERMS.modified']")
    ?.getAttribute("content");

  const preambleHTML = entryDocument.querySelector("#preamble")?.innerHTML;
  const preamble = convert(preambleHTML, {
    ignoreHref: true,
    preserveNewlines: false,
    wordwrap: false,
  });

  return {
    identifier,
    title,
    author,
    firstPublishedDate,
    lastUpdatedDate,
    preamble,
    archive: `${archive}`,
  };
}
