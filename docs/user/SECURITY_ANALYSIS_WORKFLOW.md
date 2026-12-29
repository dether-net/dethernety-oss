---
title: 'Security Analysis Workflow'
description: 'How to run security analysis and interpret results to improve your threat models.'
category: 'analysis'
position: 6
navigation: true
tags: ['intermediate', 'guide', 'analysis', 'ai-analysis', 'findings', 'practical', 'workflow']
---

# Security Analysis Workflow

*How to run security analysis and interpret results to improve your threat models.*

## Analysis Overview

Security analysis in Dethernety is provided entirely by modules. The core platform does not ship with built-in analysis logic — instead, modules define what analysis types are available, how they evaluate your model, and what kind of results they produce. This means:

- The analysis types you see depend on which modules are loaded for your model
- Different modules may use different approaches: rule-based (OPA/Rego policies), AI-assisted, or a combination
- Results, severity scales, and recommendation formats vary by module
- You can have multiple analysis types available at once if several modules are loaded

### What the OSS distribution ships

**One analysis type: Threat Report.** It comes from the `dethernety-threat-report` module and is a read-only posture snapshot over an existing model — a set of graph queries, not an AI run. It asks no questions, streams no reasoning, and adds nothing to your model. Its output is the interactive report documented in [Threat Report](threat-report/README.md).

**The `dethernety-general` module contributes no analysis type at all.** Its Rego policies do evaluate your model — that is what derives exposures and countermeasures — but they run against an element's attributes as you configure them, continuously, and surface on the element's **Exposures** tab. That is a different mechanism from an analysis run, and it never appears in the **New analysis** menu. See [Understanding Security Exposures](COMPONENT_CONFIGURATION_GUIDE.md#understanding-security-exposures).

So on a stock OSS install, the **New analysis** menu offers exactly one entry. Additional modules add specialized analysis types — compliance checks, framework-specific assessments, AI-assisted evaluation — and everything below that describes AI behaviour applies only when such a module is installed.

**What analysis gives you:**
- Find security issues you might miss in manual review
- Get findings mapped to industry frameworks (MITRE ATT&CK, D3FEND) when the module supports it
- Specific recommendations for addressing findings
- Findings that can be converted into trackable issues

## Running Analysis

### Creating an analysis

1. **Open your model** in the data flow editor (click its tile in the Browser).
2. **Click the sparkle button** on the canvas toolbar — its tooltip reads **Analyses**. A dialog titled **Analyses of** and the model's name opens, listing this model's analyses.
3. **Click "New analysis"**. This button *is* the type menu — it opens a list with **one entry per analysis type** your installed modules provide.
4. **Click the type you want.** The analysis is created immediately and appears as a new row.
5. **Click "Run"** in that row to start it.

![The "Analyses of E-commerce Platform" dialog. The New analysis button is at the top right. The table has one row, a Threat Report, with when it was created and updated, the status Done, the View results button, and the overflow menu.](images/analysis/analyses-dialog.webp)

**You are never asked for a name or a description.** The new analysis takes the analysis type's own name for both — a Threat Report analysis is called *Threat Report*. Renaming is a separate, later step:

1. Open the row's **overflow menu** (⋮) and choose **Rename** or **Edit description**.
2. Type the new text. Click away to save it, or press Esc to cancel. For a name, Enter saves too.

Do it early. Give the run a name that says what it was for — *Pre-release review, March* — before you accumulate five rows all called *Threat Report*.

### Watching a run

Each row shows a **phase**, not a raw status, and the row's single primary button follows that phase:

| Phase | What it means | Primary button |
|-------|---------------|----------------|
| **Ready** | Created, never run — or run, with no result stored | **Run** |
| **Working** | A run is in progress | **View progress** |
| **Paused** | The run has stopped and is waiting on you | **Answer** (with a dot) |
| **Done** | A run finished and produced a result | **View results** |
| **Failed** | The run errored — hover the status for the reason | **Retry** |

**Done, not "idle".** A finished analysis reads **Done** and offers **View results**; a never-run one reads **Ready**. The overflow menu (⋮) holds the rest: **Re-run** once a run is Done or Failed, and **Delete**, which asks first and is hidden while a run is in flight (Working or Paused).

**Progress and questions are module capabilities.** Clicking **View progress** opens a dialog named after the analysis. It says how the run stands and lists the messages the running module streams back, newest first — for an AI module that is its reasoning trail; for a module that streams nothing, it says *No messages yet*. You can close it at any time: the run goes on.

If a module pauses a run to ask you something, the row goes to **Paused**. Click **Answer**: the same dialog shows the question above the messages. Choose or type your answer and click **Send answer**, and the run goes on. With **Answer later** the run stays paused. Some modules ask in a workspace of their own; **Answer** then takes you there. If a run fails while the dialog is open, it shows the reason and offers **Retry**.

Neither surface does anything for the OSS **Threat Report** analysis, which runs to completion without streaming messages or asking questions.

### What modules can offer

What appears in the **New analysis** menu depends entirely on which modules are installed. A module might provide one analysis type or several:

- Quick vulnerability scans based on component configuration
- AI-assisted threat evaluation with interactive Q&A
- Compliance checks against specific regulatory frameworks
- MITRE ATT&CK mapping and countermeasure recommendations

## Understanding Results

### Result structure

Result format and content depend on the module that runs the analysis. Common elements include:

**Findings:**
- **Severity** -- how the module classifies risk (the scale and labels vary by module)
- **Description** -- what the issue is
- **Impact** -- business and technical consequences
- **Recommendations** -- steps to address the finding

**Framework mappings** (when the module supports it):
- **MITRE ATT&CK** -- attack techniques that could exploit identified issues
- **D3FEND** -- defensive measures that can protect against threats
- **Compliance** -- regulatory requirements related to findings

Some modules also produce a system overview with architecture summaries and data classification before listing findings.

### Working with results

**Review Process:**
1. **Open Results**: Click **View results** in the analysis row (the primary button on a **Done** analysis). The results open on their own page, rendered by the module that produced them.
2. **Priority Review**: Start with highest severity findings
3. **Understand Context**: Review which components and data flows are affected
4. **Plan Response**: Decide on accept, mitigate, transfer, or avoid strategies

**Key Questions to Ask:**
- Which findings require immediate action?
- What findings can be addressed with security controls?
- Are there patterns across multiple findings?
- Which findings align with our compliance requirements?

## Report Details

Report details are facts about an analysis that its exported reports print: the **client** a report is prepared for, its **author**, the **project** it belongs to, and up to ten **custom fields** of your own, each a label and a value.

### Setting the report details

1. **Open the results.** Click **View results** in the analysis row.
2. **Click Report details.** It is the card icon in the results toolbar, next to **Open model** and **Analyses**. The **Report details** dialog opens. The button stays disabled until the results have loaded.
3. **Fill in Client, Author and Project** as you need them, up to 120 characters each. The counter under a field shows how many you have used. Leave a field empty for none.
4. **Click Save.** The dialog closes.

To remove a value, empty its field and click **Save**. **Save** stays disabled until you change something, and it saves only what you changed, so someone else's change to the client, author or project is kept. The custom fields are saved as one list: if you change any of them, your list replaces the stored one.

### Adding custom fields

1. **Click Add field** under **Custom fields** in the **Report details** dialog. A row with a **Label** and a **Value** appears.
2. **Type the label**, up to 40 characters, and **the value**, up to 120.
3. **Repeat for each field you need.** You can add up to ten; **Add field** is disabled after the tenth.
4. **Click Save.**

To remove a field, click the **×** at the end of its row, then click **Save**. A row with neither a label nor a value is ignored.

Each field needs a label and a value, and its label needs at least one letter or digit. Two fields cannot have the same label: labels that differ only in upper and lower case, or in the number of spaces between words, count as the same. A problem with a row shows under it once you move out of one of its fields.

**A suggestion from another analysis.** When every field in the dialog is empty and another analysis of the same element has report details, the dialog shows *From another analysis of the same element:* with a summary of them, for example *Example Ltd · author · 3 custom fields*: the client's name, then what else they hold. Click **Use these details** to fill in every field from them, check them, then click **Save**. Nothing is saved until you click **Save**, and the suggestion is never applied on its own.

**What the values belong to.** Report details belong to this analysis only. Other analyses of the same element keep their own.

**Where they appear.** Reports that support report details print them when you export them; some reports print only the client. The values are read at export, so set them before you export.

| Detail | On the cover | In **About this report**, at the end |
|--------|--------------|--------------------------------------|
| Client | **Prepared for** | **Client** |
| Project | **Project** | **Project** |
| Author | **Author** | **Author**, in place of **Exported by** |
| Custom fields | A **Report details** block below the other facts, in the order you gave them | Not printed |

When you set an author, the report does not print **Exported by**, so the account that exported it, which can be an email address, does not appear in the report.

| Message | What to do |
|---------|-----------|
| *At most 120 characters.* or *At most 40 characters.* | Shorten the field. Its counter shows how many characters it has. |
| *Add a label, or remove the field.* or *Add a value, or remove the field.* | Fill in the missing half of the row, or click its **×**. |
| *A label needs a letter or digit.* | Give the label at least one letter or digit. |
| *Another field has this label.* | Rename one of the two fields. Case and spacing do not make two labels different. |
| *The report details are too long in total; shorten some fields.* | Every field is within its limit, but together they are more than an analysis can hold. Shorten or remove some fields. |
| *The report details are too large to save.* | Together the details are more than an analysis can hold. Shorten or remove some fields. |
| *The client name contains a character a report cannot print…* (or *The author…*, *The project…*, *A custom field…*) | Remove control, text-direction or invisible characters, often left by a copy and paste. |
| *This analysis is not bound to a model element, so it cannot have report details.* | Report details need an analysis of a model element. |
| *This analysis no longer exists.* | The analysis was deleted while the dialog was open. Close the dialog. |
| *You are not allowed to change the report details of this analysis.* | Your account cannot change this analysis. Ask an administrator. |
| *Your session has ended. Sign in again, then save.* | Sign in again, then click **Save** again. |
| *The report details couldn't be loaded.* | Close the dialog and open it again. If it keeps happening, reload the page. |
| *The report details couldn't be saved. Try again.* | Click **Save** again. |

### Printing a report as PDF

A report export downloads as an `.html` file. To turn it into a PDF:

1. **Open the downloaded file** in your browser.
2. **Open Print** (Ctrl+P, or Cmd+P on a Mac) and choose **Save as PDF** as the destination.
3. **Turn off the browser's own headers and footers.** In Chrome, clear **Headers and footers** under **More settings**; otherwise Chrome prints the file's path on every page.
4. **Save.**

Page numbers print in browsers that support CSS page margin boxes (Chromium-based browsers).

## Converting Findings to Issues

A module's results view can hand a finding to the platform's issue workflow. What it opens is the same in every module, because the platform owns it.

### Raising a new issue from a finding

1. **Trigger the issue action** on the finding in the results view. The **Add issue** dialog opens on **New issue**. Its first line says what the issue will link to.
2. Choose the **Class** and check the **Name**, which starts as *{finding} on {element}*.
3. Choose the **Severity**, and set the **Owner** and the **Due** date under **Details**.
4. Click **Create**. You stay on the results, and a message confirms the issue, with **View in Issues**.

**What gets linked:** the finding, or its element when the finding is not in the model. **Not the analysis run**: nothing on the issue says which analysis produced the finding. See [What gets linked](ISSUE_MANAGEMENT_GUIDE.md#what-gets-linked).

**Why raise an issue at all:**
- **Traceability**: a link from the tracked work back to the finding it is about
- **Team coordination**: an owner, a severity, a due date and a status
- **Progress tracking**: a record that survives the next analysis run

Issues are tracked entirely within Dethernety. See [Another issue tracker](ISSUE_MANAGEMENT_GUIDE.md#another-issue-tracker).

### Adding a finding to an existing issue

In the same dialog, click **Add to existing**, choose the issue and click **Add to issue**. You stay on the results, so you can go on with the next finding. See [Add to an existing issue](ISSUE_MANAGEMENT_GUIDE.md#add-to-an-existing-issue).

## Best Practices

### Analysis strategy

**Regular Analysis:**
- Run analysis after significant model changes
- Periodic reviews for ongoing projects
- Before major deployments or releases

**Analysis Selection:**
- If a module offers multiple analysis types, start with lighter assessments for routine checks and use deeper analysis for complex systems or high-risk scenarios
- For compliance requirements, look for modules that provide framework-specific analysis

### Result management

**Prioritization:**
- **Critical/High**: Address immediately, may require stopping deployment
- **Medium**: Include in current development cycle
- **Low**: Plan for future improvement cycles

**Documentation:**
- **Accept decisions**: Document business justification for accepted risks
- **Mitigation plans**: Track implementation of security controls
- **Progress updates**: Regular notes in the issue's log

### Team collaboration

**Analysis Reviews:**
- Include security team in analysis result reviews
- Involve development teams in remediation planning
- Engage compliance teams for regulatory findings

**Communication:**
- Use analysis results to communicate risks to stakeholders
- Convert technical findings into business impact language
- Share analysis reports with relevant teams and management

## Common Analysis Patterns

### New system analysis
```
1. Complete initial model → Run full analysis
2. Review all findings → Create issues for critical/high items
3. Implement controls → Re-run analysis to verify improvements
4. Track remaining issues → Plan ongoing security improvements
```

### Ongoing system analysis
```
1. Model updates → Quick analysis to check new issues
2. Periodic reviews → Full analysis for complete assessment
3. Change impact → Analysis after significant architecture changes
4. Compliance cycles → Specific compliance analysis as required
```

### Pre-deployment analysis
```
1. Final model review → Ensure model reflects current architecture
2. Full analysis → Complete security assessment
3. Critical issue resolution → Must fix before deployment
4. Risk acceptance → Document any accepted risks with justification
```

---

**Next Steps:**
- **[Threat Report](threat-report/README.md)**: Read, filter, and export the OSS analysis type's output
- **[Managing Findings](MANAGING_FINDINGS.md)**: Affirm, dispose, and customize exposures and countermeasures
- **[Working with Security Controls](WORKING_WITH_SECURITY_CONTROLS.md)**: Implement recommended countermeasures
- **[Issue Management Guide](ISSUE_MANAGEMENT_GUIDE.md)**: Track and manage analysis findings
- **[Understanding Modules](UNDERSTANDING_MODULES.md)**: Where analysis types come from