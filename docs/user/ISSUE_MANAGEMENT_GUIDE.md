---
title: 'Issue Management Guide'
description: 'Raise issues from an exposure, an element, a data item, a risk or a model; track them on the Issues page; close them, with a reason or as duplicates.'
category: 'issues'
position: 8
navigation: true
tags: ['intermediate', 'guide', 'detailed', 'issues', 'filtering', 'duplicates', 'practical']
---

# Issue Management Guide

*Track the work your threat model asks for: raise an issue where you find the problem, follow it on the Issues page, and close it with a reason.*

## Overview

An **issue** is a piece of work to track. It has a class, a severity, a status, an owner and a due date. It links to what it is about, and it keeps a log of what happened to it.

Four things to know before you start:

- **You judge the severity.** An exposure's score is shown for reference. It never sets the severity.
- **Closing an issue changes nothing in the model.** The exposure or risk it links to stays as it is.
- **An issue belongs to the models of what it links to.** It has no model of its own, so it can belong to several, or to none.
- **Issues live in Dethernety.** Nothing is sent to another tracker. See [Another issue tracker](#another-issue-tracker).

### Issue, risk or finding?

The Issues page says it in one line while it is empty: *An issue is work to track. A risk is something that may happen, judged by management.*

| You want to | Use |
|---|---|
| Track work that somebody has to do | An **issue** |
| Record something that may happen, with a likelihood and an impact | A **risk**. See [Managing Risks](MANAGING_RISKS.md) |
| Say that a finding is real, or that it does not apply | A **disposition** on the exposure. See [Managing Findings](MANAGING_FINDINGS.md) |

### Where issue classes come from

A class says what kind of issue it is, and adds fields of its own. **Modules** supply the classes. The General module, which ships with Dethernety, has five:

| Class | Use it for | Its own fields |
|-------|------------|----------------|
| **Vulnerability** | A known flaw in software you use or build, often with a CVE | CVE ID, CVSS Score, Affected package and version, Remediation Steps |
| **Missing Security Control** | A control that should exist and does not | Control Type, Security Domain, Control Description, Implementation Plan |
| **Configuration Error** | The design is right, but a setting is wrong | Config Type, Environment, Root Cause, Resolution Steps |
| **Design Flaw** | The design itself is the problem | Flaw Type, Consequence, Recommended Change |
| **General** | Anything else | None |

There is no class for a threat: record it as a [risk](MANAGING_RISKS.md). Other modules can add classes. See [Understanding Modules](UNDERSTANDING_MODULES.md).

## Raise an issue

Start from the thing the issue is about, and the issue is linked to it. Every place below has an **Add issue** button with a warning triangle and a plus.

| Start from | Where the button is | What is linked |
|---|---|---|
| An exposure | Open an element's settings window, go to the **Exposures** tab and click the exposure's name. The button is at the bottom left of the dialog that opens, before **Add risk** | The exposure |
| An element | The element's settings window (double-click the node or the flow on the canvas), at the bottom left, before **Add risk**. The element must be saved | The element |
| An attribute | The element's expanded **Attributes** view, beside the title of each entry of the **Guide** | The element. The attribute's name goes into the issue's name |
| A data item | The **Data** dialog, at the bottom left after **Delete**, for a data item that already exists | The data item |
| A model | The **Model** dialog, at the bottom left, before **Add risk** | The model |
| A risk | The **Risks** page: expand the risk. The button is in its **Issues** section | The risk |
| Something in the Threat Report | Under the map on the **Start here** tab, for the [selected place](threat-report/READING_THE_REPORT.md#places-to-look-at-first). At the bottom of the details of an [exposure](threat-report/WORKING_WITH_FINDINGS.md#deciding-on-an-exposure), of a data flow that [breaks a zone rule](threat-report/READING_THE_REPORT.md#what-mends-it) or is worth a check, and of the [window of an element](threat-report/READING_THE_REPORT.md#the-element-window) | The exposure, the data flow or the element |
| A finding in an analysis result | The issue action of the module's results view | The finding |
| Nothing in particular | **New issue** on the Issues page | The model you choose, or nothing |

The button's tooltip says when there are unfinished issues already, such as *2 unfinished issues already on this element*.

### What gets linked

**One thing is linked: the one you started from.** The first line of the dialog names it, after **Links to**.

- An exposure's element and model are not linked beside it. You still see them: the link names the element, and the issue belongs to the exposure's model.
- The analysis run that produced a finding is not linked.
- When a finding is not in the model, because it was deleted or is part of an analysis only, its element is linked instead, and the dialog says so.

### Create a new issue

1. Click **Add issue**. The dialog opens on **New issue**.
2. Choose the **Class**. It starts as **General**, or as the class an analysis suggests for its finding. The fields below change with it. You cannot change the class after you create the issue.
3. Check the **Name**. From an exposure it starts as *{exposure} on {element}*. From an element, a data item, a risk or a model it starts empty.
4. Choose the **Severity**, or leave it on **Not rated**. For an exposure with a score the dialog shows *Exposure score (CVSS-like): 7.5. For reference only; it does not set the severity.*
5. Fill in the **Description** and the class's own fields. A field marked **Recommended.** is worth an answer, but you can leave it empty.
6. Open **Details** to set the **Owner**, the **Due** date and an **External link**.
7. Click **Create**.

You see *"{name}" created.* with **View in Issues**. Nothing is saved before you click **Create**, and **Cancel** asks first when you have typed something.

**When Create stays off,** the line beside it says why: *Create needs: …* lists the empty fields, and *Fix: …* lists the fields to correct. Only the class and the name are required.

**If you change the class after filling in its fields,** answers that the new class has no field for are not saved. The dialog names them. Choose the earlier class to get them back.

### Create an issue from the Issues page

Click **New issue** at the top right. The dialog is the same, with a **Model (optional)** field first. When the page is filtered to one model, that model is already filled in. Choose no model for work that belongs to none.

## Add to an existing issue

Use this when the work is already tracked and you found one more place that needs it.

1. Click **Add issue** on the exposure, element, data item, model or risk.
2. Click **Add to existing**. The list shows the unfinished issues: first those that already link to this place, tagged such as **on this element**, then those of the same model, then the rest.
3. Type in the search to find an issue that is not shown.
4. Choose an issue and click **Add to issue**.

You see *Added to "{name}".* with **View in Issues**. An issue that already links to this exact thing cannot be chosen.

When a finding already has an unfinished issue, the dialog says so before you create another.

## Find issues

Click **Issues** in the navigation. The page lists the issues of all your models. It starts with the unfinished ones, the most severe first.

![The Issues page. At the top are the search field, the Status and Group by choices, and New issue; below them, the Model, Class, Severity and Owner filters, with Model set to E-commerce Platform, and a line that says how many issues the filters hide. The list has one issue, with its severity, status and links. The folded Issue counts panel is on the left.](images/first-model/issues-page.webp)

### Search

The search box looks for plain words in the name, description, class, owner, models, class fields and linked things. An issue must hold every word you type. Upper and lower case are the same. There is no query language.

### Filters

| Control | What it does |
|---|---|
| **Status** | **Unfinished** (the default: open, in progress and on hold), **Closed** or **All** |
| **Group by** | **None**, **Severity**, **Model** or **Class** |
| **Model** | One or more models, or **No model** |
| **Class** | One or more classes |
| **Severity** | One or more severities, or **Not rated**, each with its count |
| **Owner** | One or more owners, or **No owner** |
| **Overdue · n** | Unfinished issues whose due date has passed |
| **No live exposure · n** | Unfinished issues whose linked exposures are all gone or settled by a disposition. Check each one before you close it: gone does not mean fixed |

**Clear filters** returns to the default view. It reads **Show all** when the default view would hide every issue.

The filters you set are not in the page's address, so you cannot bookmark the view from there. You can write an address that opens the page [filtered to one model](#link-to-an-issue).

### The side panel

**Issue counts**, at the left of the table, shows how the issues spread over **Severity**, **Status**, **Model** or **Due**, with a bar and a count for each value. It is closed at first. Click its narrow strip to open it. The page remembers whether you left it open, but in a narrow window it always starts closed.

- **Click a row** to list only its issues. Click more rows to add them, and click a row again to remove it.
- **The panel and the filters above the table are the same filters.** What you choose in one shows in the other. The statuses you pick in the panel, and a due period other than overdue, show above the table as a chip, such as *Status: Open, On hold*. Click the chip to remove them.
- **The counts follow your other filters and the search.** **Status** counts closed issues too, unless you filter by a due date or by **No live exposure**, which are about unfinished issues only.
- **Due** counts unfinished issues only: **Overdue**, **Next 7 days** (today included), **In 8 to 30 days**, **Later** and **No date**.
- **Model** counts an issue in each model it belongs to.

### The table

| Column | Shows |
|---|---|
| **Issue** | The name, with the class and when it last changed under it |
| **Severity** | The severity, or *Not rated* |
| **Model** | The model, or how many models. Hidden when every issue has the same one, or while grouped by model |
| **Status** | The status, with the reason on a closed issue: *Closed · Won't do* |
| **Owner**, **Due** | The owner and the due date, marked **overdue** once it has passed |
| **Links** | What it links to and how that stands, such as *3 exposures (1 gone, 1 accepted) · 1 risk (open)* |

Click a heading to sort by it, and again to reverse the order. **Links** does not sort. A long list shows 200 issues at a time, with **Show more**.

When there are more issues than the page can read, it says *Only {n} issues are listed; there are more. Search and filters cover only the listed ones.*

## Work on an issue

Click a row to expand it. You see the description, the class's fields, the owner, the due date, the external link, the linked things and the log.

![The issue "JWT signature bypass (alg=none / alg-confusion) on API requests", expanded on the Issues page. Its row shows the class Vulnerability, High, the model, Open and 1 exposure. Below, its description and model are on the left; the Linked band, with the exposure, and the Log band, with a field for a note, are on the right. Along the bottom are Edit, Start, Put on hold, the Close as choices Fixed, Won't do and Duplicate of, and Delete.](images/first-model/issue-card.webp)

### Status

An issue has one of four statuses:

| Status | Meaning | How to set it |
|---|---|---|
| **Open** | Nobody has started | A new issue. **Back to open** on one in progress or on hold, **Reopen** on a closed one |
| **In progress** | Somebody works on it | **Start** |
| **On hold** | It waits for something | **Put on hold…**. You can say why |
| **Closed** | No more work | One of the **Close as** buttons |

The first three together are called **unfinished**.

### Close an issue

Next to **Close as**, choose the reason:

| Reason | Use it when | What it asks |
|---|---|---|
| **Fixed** | The work is done | Nothing |
| **Won't do…** | You decided not to do the work | Why. A reason is required |
| **Duplicate of…** | Another issue tracks the same work | Which issue. See [Duplicates](#duplicates) |

- **Closing changes no exposure and no risk.** If a linked exposure is still in the model, the message says so: *1 linked exposure is still live.*
- **Won't do does not accept the risk.** Record that on the exposure, with a disposition, or on the risk, with a treatment.
- **Undo** in the message takes back a start, a hold, a move back to open, or a close as fixed or won't do. While the message shows, Ctrl+Z (Cmd+Z on a Mac) does the same, unless you are typing in a field.
- **Reopen** makes a closed issue open again.

To close several issues as fixed, tick them and click **Close as fixed**.

### Edit an issue

Click **Edit**. You can change everything except the class. Click **Save**.

If someone else changed the issue after you opened it, your save does not overwrite their change. The dialog says *Someone else changed this issue. Reload to get the latest version; your changes are kept.* Click **Reload**, check the fields, and save again. When you both changed the same field, the dialog names it.

### Linked things

The **Linked** section lists what the issue links to, and how each one stands now:

| Line | Meaning |
|---|---|
| *Present* | It is in the model |
| *Present · affirmed by {who} on {day}* | The exposure is affirmed: confirmed and still live |
| *{disposition} · by {who} on {day}* | The exposure has a disposition, such as Risk Accepted. *needs review* follows when the disposition is out of date |
| *Superseded by a user's copy* | The exposure was customized. The copy takes its place |
| *Open · {treatment}* | A risk, with its status and treatment |
| *Gone. That does not mean it is fixed.* | The exposure is no longer in the model |
| *Gone* | Another linked thing was deleted |

A deleted thing keeps its line, with the name it had. A list of more than ten things has pages, with those to check first.

- **Open in model**, **Open model**, **Open results** and **Open in Risks** take you to the linked thing.
- **Unlink** removes the link, after a question. The thing itself stays, and the log keeps its name.
- **Link a model…** links one more model. To link anything else, open it and use [Add to existing](#add-to-an-existing-issue).

### The log and notes

The **Log** section shows what happened, the newest first: who created the issue, each change of status, severity, owner and due date, what was linked, and the notes. A log of more than ten entries has pages.

- Write in **Add a note** to say what you found or decided.
- You can edit or delete **only your own notes**. An edited note is marked *edited*.
- The other entries cannot be changed.

### Delete an issue

**Delete** removes the issue with its links and its log. What it links to stays. There is no undo. Close an issue instead when you want to keep its record.

## Duplicates

When several issues track the same work, keep one and close the others as duplicates of it.

1. On the Issues page, tick the issues: 2 to 51 of them, with the one that stays.
2. Click **Close as duplicates…**.
3. Under **Which issue stays?**, choose the one to keep.
4. Click **Close as duplicates**.

For one issue, expand it, click **Duplicate of…** and choose the issue it repeats.

What happens:

- **The issue that stays gains the links of the others.**
- **The others are closed** with the reason **Duplicate**. Each keeps its own log, fields and links, and shows *Duplicate of* with the name of the one that stays.
- **There is no undo.** You can reopen an issue, but the links it gave to the other one stay there.

An issue that is itself closed as a duplicate cannot be the one that stays.

## When a model is deleted

Deleting a model deletes the issues that belong to no other model. An issue that also belongs to another model stays.

The delete dialog tells you how many before you confirm, such as *This also deletes 4 issues that belong to no other model, 2 of them unfinished.*

Deleting an element, an exposure or a risk deletes no issue. The issue's link then reads *Gone*.

## Issues on the home page

The **Unfinished issues** card shows how many unfinished issues you have of each severity. Click a severity to open the Issues page filtered to it. The card lists the most severe issues or the ones changed last, and says how many had no change in 30 days.

## Link to an issue

An address of the form `/issues?issue={issue id}` opens the Issues page with that issue expanded. **View in Issues** uses it too. When the filters would hide the issue, the page changes them and says so.

`/issues?model={model id}` opens the page with **Model** set to that model and the other filters at their defaults, so it lists the model's unfinished issues. The issue count in Home's [**Open a model** dialog](WORKING_WITH_SECURITY_CONTROLS.md#finding-a-control-or-model) uses it.

The page applies a link once and then removes it from the address, so a reload shows the page as usual.

## Another issue tracker

**No connection to another tracker ships with Dethernety.** Nothing you do here reaches Jira, ServiceNow, GitHub or any other tracker.

To point to a ticket that exists elsewhere, put its address in the issue's **External link**. The address must start with `http://` or `https://` and hold no user name or password.

## Issues from an earlier version

Issues created before issues had a log, close reasons and links that remember names have another format. They are not converted, and the Issues page does not show them. Create the ones you still need again.

## Troubleshooting

| Message | What happened | What to do |
|---|---|---|
| *Someone else changed this issue. Check the latest version and try again.* | The issue changed after you read it | Look at the new version, then make your change again |
| *This issue no longer exists.* | The issue was deleted | Nothing. Refresh the page |
| *That no longer exists, so it cannot be linked.* | The thing to link was deleted meanwhile | Check the model |
| *An issue holds at most 256 links. Unlink something first.* | The issue is at its limit | Unlink what you no longer need, or create a second issue |
| *No module provides an issue class.* | No loaded module has issue classes | Ask an administrator to check the modules |
| *You don't have permission to change this issue.* | Your account may not change issues | Ask an administrator |
| *Couldn't save. Check the connection and try again.* | The platform could not be reached | Check the connection, then try again |

---

**Next Steps:**
- **[Security Analysis Workflow](SECURITY_ANALYSIS_WORKFLOW.md)**: Run an analysis and raise issues from its findings
- **[Managing Findings](MANAGING_FINDINGS.md)**: Affirm, dispose, and customize exposures and countermeasures
- **[Managing Risks](MANAGING_RISKS.md)**: Record and treat what may happen
- **[Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md)**: Add the control an issue asks for
