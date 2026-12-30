---
title: 'A First Review, Step by Step'
description: 'Follow one real case through the Threat Report, from the first look to a decision'
category: 'documentation'
position: 3
navigation: true
tags: ['threat-report', 'reporting', 'walkthrough', 'review', 'example']
---

# A First Review, Step by Step

This page follows one team through its first review. They start with 332 open exposures and nothing decided. They end with one place they understand, one question for a colleague and two decisions.

The model is **OrderDesk**, an online order service for a small shop. Its crown jewel, the component most worth protecting, is the **Orders database**.

> **Follow along with your own model.** You need a report first: see [Getting Started](./GETTING_STARTED.md). Your names and numbers will differ, but the steps are the same.

---

## 1. Where do we look first?

The report opens on **Start here**. The team reads the four lines at the top, then the first place in the list.

![The Start here tab before any decision. The four lines at the top say: 332 open exposures on 42 elements, 38 critical and 207 high, none of them reviewed yet; Orders database, your crown jewel, can be reached from outside in 2 steps; 9 data flows break your own zone rules; 0 of 43 elements have a control recorded. The first place, Webhook receiver, is selected. On the map beside the list, a line runs from Payment vendor to Webhook receiver, and a dashed line from there to Log platform.](../images/threat-report/review-1-start-here.webp)

Nothing is reviewed, the crown jewel is two steps from outside, and no control is recorded.

The first place is **Webhook receiver**. The report says why: *Payment vendor connects straight to it. Every drawn route from there to Orders database passes here.* The next two places are much like it, but **Webhook receiver** has more different exposures, so it comes first. This is [an order to work in](./START_HERE.md#why-is-this-place-first), not a list of the most likely attacks.

## 2. What is this component?

The team clicks the name **Webhook receiver**. Its [window](./ELEMENTS_AND_MAPS.md#the-element-window) opens.

![The window of Webhook receiver. On the left: it is an Application Service that receives payment status events from the payment vendor, and it lies between the outside and Orders database. It has three data flows, from Payment vendor, to Log platform with the note "breaks a zone rule", and to Orders database. Under "Controls on it" stands "None is recorded in the model." On the right are a map and its 8 open exposures, 2 critical and 6 high.](../images/threat-report/review-2-element.webp)

It takes payment status events from the vendor, writes them to the database, and sends logs to a log platform. All three data flows carry confidential data. The component has eight open exposures and no control of its own in the model.

From here on, someone who knows the component should be in the room.

## 3. How does it lie on the way to the database?

In the window, they click **The routes**. The **Routes** tab opens, and they select the row **Payment vendor**.

![The Routes tab, on "To a crown jewel". The table lists On-call engineer with 2 steps, Payment vendor with 2 and Customer with 3. The row Payment vendor is selected, and every route from it passes Webhook receiver. On the map, the route runs from Payment vendor through Webhook receiver to Orders database. Below it stands "Every drawn route passes Webhook receiver."](../images/threat-report/review-3-route.webp)

There are two steps, and every drawn route passes **Webhook receiver**. So a control there is on every one of these routes.

The tab does not say that such a control would work, or how hard the way is. It knows nothing about stolen credentials or a connection that nobody drew. And it is about the payment vendor only: the routes from **Customer** and **On-call engineer** pass other components. See [How to read this correctly](./ROUTES.md#how-to-read-this-correctly).

## 4. Is the broken rule a mistake?

Back on **Start here**, the place has a line with a warning sign: *Webhook receiver logs: data goes to a partner with no approved channel.* The team clicks it.

![The Zone rules tab. The table lists the data flows that break a rule, 9 in all. Webhook receiver logs is selected: from Webhook receiver to Log platform, from the zone Internal to Vendor, carrying Confidential data. The details say "Data goes to a partner with no approved channel." Under "What mends it" stand "Approve the channel, or change the flow." and the link "Open the zoning of Orders namespace".](../images/threat-report/review-4-zone-rule.webp)

Confidential logs go to an outside partner, and the model does not say that this is meant. There are [two ways to mend it](./ZONE_RULES.md#what-mends-it):

- **It is meant.** Then somebody [approves the channel](../BOUNDARY_TRUST_ZONES.md#declare-approved-channels) in the zoning of the boundary **Orders namespace**.
- **It is not meant.** Then the data flow has to change, in the system and in the model.

Nobody in the room knows who agreed to it. They do not guess.

## 5. Who can answer the question?

At the bottom of the details, they click **Add issue**. The dialog is already filled in.

![The Add issue dialog. The first line says "Links to Webhook receiver logs", a data flow. The class is General, the name is "Broken zone rule on Webhook receiver logs" and the severity is Not rated. The description says: "Data goes to a partner with no approved channel. Webhook receiver → Log platform, from Internal to Vendor. Approve the channel, or change the flow."](../images/threat-report/review-5-issue.webp)

They add their question to the description: who agreed that these logs go to the log platform? Under **Details** they set an owner, then click **Create**. The review can go on. See [Raise an issue](../ISSUE_MANAGEMENT_GUIDE.md#raise-an-issue).

## 6. Which exposures apply here?

On **Start here**, they click **Show 26 exposures**. The **Exposures** tab opens with only this place: the 8 on the component, and 18 on the data flow from the vendor and the one to the log platform.

![The Exposures tab, limited to one place: "26 of 332 exposures, 25 different ones", with the filter "Only: Webhook receiver". The first exposure, Injection, critical with score 9.8, is selected. Its details say that the component lies between the outside and Orders database, that no control is recorded on it, and what the exposure is. The buttons Dispose and Affirm are at the bottom right.](../images/threat-report/review-6-exposures.webp)

The first one is **Injection**, critical. The [severity](./REFERENCE.md#severity) comes from the score and sorts the list. Whether the exposure applies is for the team to say.

They read **What it is**: input that nobody checks ends up in a query. The receiver takes input from outside and writes to the database, so this applies. They click **Affirm**. The exposure stays open, as **Confirmed**. Nothing is mended yet, but nobody has to ask again whether it applies.

## 7. What does not apply?

Further down is **Cross-site scripting**. It is about script that runs in the browser of a user. The receiver has no web pages, so they click **Dispose**.

![The Dispose Exposure dialog for Cross-site scripting. Not Applicable is chosen, above False Positive, Compensating Control and Risk Accepted. The reason says: "The webhook receiver has no web pages. It answers the payment vendor with a status code only."](../images/threat-report/review-7-set-aside.webp)

They choose **Not Applicable**, one of [four choices](./EXPOSURES.md#set-an-exposure-aside), and write the reason. It names a fact that others can check, also a year from now.

## 8. What did the decisions change?

The team looks at the list again.

![The Exposures tab after both decisions. A line above the tabs says "2 decisions were made here since. Recreate the report to have them in the export too." Export is grey. Webhook receiver now has 7 exposures, and Injection reads Confirmed in the Decision column. The details of Cross-site scripting show the decision Not Applicable, with its date and reason.](../images/threat-report/review-8-decided.webp)

**Injection** reads *Confirmed*. **Cross-site scripting** has left the open list of the component, which now counts 7 instead of 8. It is not gone: it stands at the end of the table, under **Set aside**, with its reason.

Both decisions are already saved in the model. The stored report does not have them yet, so a line above the tabs asks to recreate it, and **Export** is off.

## 9. Where do we stand now?

They click **Recreate** and open **Start here** again.

![The Start here tab after Recreate. The first line now says: 331 open exposures on 42 elements, 38 critical and 206 high, 330 of them not reviewed yet, 1 more was set aside. The other three lines are as before. Webhook receiver is still the first place, now with "Show 25 exposures", and still has the warning about its logs.](../images/threat-report/review-9-after.webp)

Now 331 exposures are open instead of 332. Of these, 330 are not reviewed, and 1 more was set aside. The place shows 25 exposures instead of 26. The confirmed exposure still counts as open, because it is.

The broken rule is still there too: an issue changes nothing in the model. It goes away when the channel is approved or the data flow changes, and the report is recreated.

---

## What the review achieved

The number went down by one. **That is normal.** The value is in what the team now knows:

- which place to look at first, and why
- where a control would be on every drawn route from the payment vendor to the database
- which question is open, and who has to answer it
- that one critical exposure applies, and that another exposure does not, with the reason written down

### How to go on

- **Finish the place.** 24 of its exposures are not reviewed yet. Take the critical and high ones first.
- **Give the confirmed exposure to someone.** **Add issue** works there too.
- **Take the next place on the list.** Here it is **Edge gateway**.
- **Take one exposure on many elements.** Choose **By exposure** on the **Exposures** tab. You ask one question and answer it for each element.
- **Look for what helps.** The [Techniques tab](./TECHNIQUES.md#close-the-gaps) shows what ATT&CK suggests, and what helps against many techniques at once.

### When to stop

Nobody decides 331 exposures in one sitting. Stop when a place is done, or when the next answer has to come from someone who is not in the room. Your decisions are saved, and the list is there next time.

---

## Next Steps

- **[Where to Look First](./START_HERE.md)**: how the first tab chooses and orders the places.
- **[Working with Exposures](./EXPOSURES.md)**: find exposures, and all the ways to decide on them.
- **[Checking the Zone Rules](./ZONE_RULES.md)**: what mends a data flow that breaks a rule.
- **[Export and Share the Report](./EXPORT_AND_SHARE.md)**: take the result to people who were not in the room.
- **[Guide Index](./README.md)**: all Threat Report guides.
