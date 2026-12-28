# Data notice

`data/facilities.json` is derived from the **Sierra Leone National Health Facilities Dataset, Version 01**
by the Sierra Leone Ministry of Health and Sanitation (MoHS) and GRID3 (CIESIN, Columbia University),
https://doi.org/10.7916/ag19-s334, licensed under **CC BY 4.0** (https://creativecommons.org/licenses/by/4.0/).
Copyright 2023 MoHS and the Trustees of Columbia University in the City of New York.

Changes made by `scripts/build-data.mjs`: whitespace tidied; facilities with no GPS point (recorded as 0,0)
kept for name search but marked `located: false`; exact duplicates removed; fields renamed.
The code in this repository is MIT-licensed; the data keeps its CC BY 4.0 licence.
