# Chrome Web Store Listing Copy

Last updated: April 13, 2026

## Short Description

Draft one short connection note from the profile page you're viewing.

## Detailed Description

Connection Note Draft helps you draft one concise connection note while you view a LinkedIn profile page.

Open a profile page, click `Generate`, and the extension reads selected visible text from the current page, combines that text with your saved intro, and sends the request to OpenAI using your own API key. It returns one short note in the panel for you to copy manually.

The extension is intentionally narrow:

- works on LinkedIn profile pages only
- generates one note at a time
- uses visible profile text from the page you already opened
- lets you copy the result manually

It does not auto-send messages, auto-connect with people, bulk scrape profiles, or store profile data in an external database.

Your OpenAI API key and default intro are stored in your Chrome profile with `chrome.storage.sync`.

## Single-Purpose Statement

This extension has one purpose: generate a single connection-note draft for the profile page the user is currently viewing.

## Reviewer Test Instructions

1. Load the extension as unpacked from the project folder.
2. Open the extension options page and enter your own OpenAI API key.
3. Optionally set a custom `Default Intro`, or leave the existing default in place.
4. Open a LinkedIn profile URL that matches `https://www.linkedin.com/in/...`.
5. Confirm a floating `Note` chip appears on the page.
6. Click the chip, then click `Generate`.
7. Confirm the extension returns one short note in the panel.
8. Click `Copy` and paste the note manually somewhere else to verify clipboard copy works.

Expected behavior:

- the extension reads visible text from the current LinkedIn profile page only when the user generates a note
- generation uses the user's own OpenAI API key
- no note is auto-sent
- there is no bulk mode, crawler, auto-connect flow, or automatic form submission

If no API key is saved, generation should fail with a settings prompt message rather than silently sending anything.

## Support / Contact

For support, bug reports, or project information, use:

robilla@bc.edu
https://github.com/cooperrobillard/linkedin-note
