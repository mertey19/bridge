# Bridge 1.1.0-alpha.1

This historical Windows preview was built locally and was never published. The portable archive requires WebView2 and keeps `bridge.exe` and `runtime` together. The separate browser package requires Node.js. Both Windows installers are unsigned.

For upgrades from 1.0, quit the app and preserve the complete profile, shared folders and hidden recovery files. The database retains schema version 1. The first upgrade snapshots committed WAL data into `before-1.1.sqlite` using `VACUUM INTO`. Local backup records are independent of pairing.

For rollback, keep the newer profile and restore a separate copy of the old profile. Use only matching identity, inbox, private files and database contents. Do not mix database journals across snapshots. DPAPI requires the original Windows user. Set `BRIDGE_PROFILE_DIR` to the absolute recovery directory for an isolated launch. Recheck absolute paths, grants and pending jobs.

[1.1 results](BRIDGE-1.1-STATUS.md) · [Current upgrade procedure](RELEASE-1.1.1.md)
