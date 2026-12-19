Test certificates for `sandbox-trust.test.ts`: a made-up root, an intermediate it signed and a
`github.com` certificate the intermediate signed, with a "CA Issuers" address. No private keys are
kept. They stand in for a TLS-inspecting proxy's chain and are trusted nowhere.
