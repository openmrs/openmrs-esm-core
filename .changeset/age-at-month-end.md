---
'@openmrs/esm-utils': patch
---

(fix) Count a person's age correctly at the end of a month. `age()` threw a RangeError for some children in their second year who were born on the 29th, 30th or 31st, on the last day of a shorter month (for example, born on 31 January 2024 and seen on 28 February 2025). Between 2 and 18 years, it could also show 12 months ("3 yrs, 12 mths") or leave out a month ("3 yrs" instead of "3 yrs, 1 mth").
