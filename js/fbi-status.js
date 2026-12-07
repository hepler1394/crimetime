// One rule for which FBI entries are still open, used by the homepage teaser (index.html)
// and the Live Case Board (live.html), for the baked snapshot and for the live API alike.
//
// The FBI keeps a poster in its public feed after the person is in custody and marks it
// with status "captured" or "surrendered". Those entries are not open cases: showing one
// under a "Wanted" chip says a person is at large when the Bureau says they are not.
// Everything else stays ("na", "located", "deceased", "recovered", a missing status):
// only the two statuses below are treated as resolved, and the raw snapshot
// (automation/fbi.json) keeps every row.
(function (root) {
    'use strict';

    var RESOLVED = ['captured', 'surrendered'];

    function normalizeStatus(value) {
        return String(value === null || value === undefined ? '' : value).trim().toLowerCase();
    }

    function isResolved(item) {
        return RESOLVED.indexOf(normalizeStatus(item && item.status)) > -1;
    }

    // Filter first, then limit, count or paginate what this returns.
    function openCases(items) {
        return (Array.isArray(items) ? items : []).filter(function (it) { return !isResolved(it); });
    }

    root.CTSFbiStatus = {
        RESOLVED: RESOLVED.slice(),
        normalizeStatus: normalizeStatus,
        isResolved: isResolved,
        openCases: openCases
    };
})(typeof window !== 'undefined' ? window : globalThis);
