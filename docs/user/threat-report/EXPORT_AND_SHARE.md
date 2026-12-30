---
title: 'Export and Share the Report'
description: 'Print the Threat Report, save it as a PDF, read it with a script, and what to say to the people who get it'
category: 'documentation'
position: 10
navigation: true
tags: ['threat-report', 'reporting', 'export', 'pdf', 'json', 'sharing']
---

# Export and Share the Report

Someone who does not use the platform needs to see the result. Give them one file that opens in any browser, or a PDF.

---

## Export it

1. Look at the header. If it says **The model changed since**, click **Recreate** first. An export shows the report as it was made.
2. For a report with your client, author or project on the cover, set the [report details](../SECURITY_ANALYSIS_WORKFLOW.md#report-details) now. They are read when you export.
3. Click **Export** in the header and choose:

| Choice | What you get |
|---|---|
| **Report to print or share (HTML)** | One file that opens in any browser. |
| **Data (JSON)** | The report as data, for your own scripts. |

![The top of the report. The header says "Up to date". The Export menu at the right is open, with two choices: "Report to print or share (HTML)" and "Data (JSON)".](../images/threat-report/export-menu.webp)

### Export is off?

You made decisions since the report was made, and the stored report does not have them yet. Click **Recreate**, then export.

---

## The printed report

![The start of the printed report, on white. The cover has a logo, the title Threat Report, the model OrderDesk, when the report was generated, the module, and a note that nothing was scanned. Under "Where you stand" are the same four lines as on the Start here tab, and links to the other parts. Under "The model" is the diagram, with a star on Orders database.](../images/threat-report/printed-report.webp)

The HTML report says what the tabs say, in the same words. What a tab folds away is written out. After the cover, it has these parts:

1. where you stand
2. the diagram of the model, with a star on each crown jewel
3. the places to look at first
4. what the report cannot see
5. the exposures, with the decisions
6. the routes from outside to the crown jewels
7. the zone rules
8. the techniques
9. who runs each element

**Who is named in it?** Each decision stands there with its date and reason, but not with the name of the person who decided. If you set no author in the report details, the end of the report names the account that exported it.

**Is it old?** If the model had changed when you exported, the cover says so. The part on techniques can then be newer than the rest, because it is [read while the report is open](./TECHNIQUES.md#what-is-not-in-the-table).

### Save it as a PDF

Open the file and print it from your browser. Chrome or Edge give the best result. See [Printing a report as PDF](../SECURITY_ANALYSIS_WORKFLOW.md#printing-a-report-as-pdf).

---

## The JSON file

The JSON file holds the stored report and what the tabs work out from it. Its field names do not follow the words on the screen, so your scripts can rely on them.

**Look at it before you share it.** It holds the whole stored report. That includes the account of the person who made each decision, which the printed report leaves out.

---

## What to say to the people who get it

They were not in the room, and they may read more into the report than it says.

- **Tell them what the report is not.** It is a reading of a drawing. It gives no score and proves nothing about the running system. See [What it does NOT tell you](./README.md#what-it-does-not-tell-you).
- **Talk about routes with care.** Steps are not effort, and a route is not an attack. See [How to read this correctly](./ROUTES.md#how-to-read-this-correctly), with an example of what to say and what not.
- **Talk about controls with care.** A linked control is not "covered". See [Talk about it correctly](./TECHNIQUES.md#talk-about-it-correctly).
- **Say what is still open.** Many exposures without a decision are normal after a first review. Say what you looked at, and what comes next.

---

## Next Steps

- **[Threat Report Reference](./REFERENCE.md#exporting)**: what to do when the export fails.
- **[Getting Started](./GETTING_STARTED.md#is-the-report-still-up-to-date)**: keep the report up to date.
- **[Guide Index](./README.md)**: all Threat Report guides.
