# Lessons

Every session reads this at the start. Kept by pm. A lesson that keeps holding becomes a GOMAD rule and leaves this file.

| Date | What happened | Rule | Why | Applies to |
| --- | --- | --- | --- | --- |
| 2027-01-01 | Dates and hours were checked only in UTC. Days showed one day early and hours were shifted for projects and browsers in other time zones (issues 331 and 335). | Test dates in a time zone that isn't UTC, and measure on the real page, before telling the owner that something is wrong or right. | A server and a test machine in UTC hide the shift that people in other time zones see. | eng, main session, anything with dates or hours |
| 2027-01-01 | Forms that save part of a record emptied the fields they didn't send (issue 344). | A form that sends part of a record never empties the rest. One general test covers every route that updates a record. | One route at a time missed others with the same fault; a general test catches a new route too. | eng, every route that updates a record |
