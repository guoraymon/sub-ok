export const SUPPORTED_CLASH_RULE_TYPES = new Set([
  "DOMAIN",
  "DOMAIN-SUFFIX",
  "DOMAIN-KEYWORD",
  "GEOIP",
  "IP-CIDR",
  "IP-CIDR6",
  "SRC-IP-CIDR",
  "IP-ASN",
  "SRC-PORT",
  "DST-PORT",
  "PROCESS-NAME",
  "PROCESS-PATH",
  "MATCH",
]);

export const NO_RESOLVE_RULE_TYPES = new Set([
  "IP-CIDR",
  "IP-CIDR6",
  "SRC-IP-CIDR",
  "GEOIP",
  "IP-ASN",
]);

export const BUILTIN_RULE_TARGETS = ["DIRECT", "REJECT", "REJECT-DROP", "PASS"] as const;
