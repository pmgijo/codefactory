---
section: changed
---
- Product Studio: before a point counts as missing, the compare searches every app and module of the new code, with enough lines around each hit to read the rule; a point only in the new app is searched for across the whole old app first.
- Product Studio: a compare verdict needs a real file on each side it speaks of, not a folder, a test or (on the old side) a config file. Otherwise the point is Unsure, a colour of its own on the maps, and is neither a gap nor a match. Saved compares are checked this way at once; points not yet searched for across the whole app read as Unsure until Compare again searches for them.
- Product Studio: an old call made to another endpoint, or not at all, counts as replaced by another design together with its fields, unless its system is marked as staying the same.
