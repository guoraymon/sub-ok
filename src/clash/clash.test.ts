import { describe, expect, test } from "bun:test";
import { isLoopbackIp, validateExternalUrl } from "../net";
import {
  decodeBase64Flexible,
  parseHysteria2Uri,
  parseProxies,
  parseProxyUri,
  parseTrojanUri,
  parseVlessUri,
} from "./proxy";
import { parseAclIni, parseRulesetLine } from "./rules";
import { buildClashYaml } from "./yaml";

describe("proxy URI parsing", () => {
  test("parses VLESS IPv6 and TLS options", () => {
    const proxy = parseVlessUri(
      "vless://uuid-1@[2001:db8::1]:443?security=tls&sni=example.com&allowInsecure=1&alpn=h2,http/1.1#IPv6%20Node",
    );
    expect(proxy).not.toBeNull();
    expect(proxy?.server).toBe("2001:db8::1");
    expect(proxy?.["skip-cert-verify"]).toBe(true);
    expect(proxy?.alpn).toEqual(["h2", "http/1.1"]);
    expect(proxy?.name).toBe("IPv6 Node");
  });

  test("deduplicates colliding proxy names safely", () => {
    const proxies = parseProxies([
      {
        prefix: "",
        uris: [
          "vless://u@1.1.1.1:443#HK",
          "vless://u@1.1.1.2:443#HK%20%232",
          "vless://u@1.1.1.3:443#HK",
        ],
      },
    ]);
    expect(proxies.map((p) => p.name)).toEqual(["HK", "HK #2", "HK #3"]);
  });

  test("parses ss, vmess, trojan, hysteria2, and tuic URIs", () => {
    const vmessPayload = Buffer.from(
      JSON.stringify({
        add: "1.2.3.4",
        port: 443,
        id: "uuid-2",
        aid: 0,
        net: "ws",
        tls: "tls",
        sni: "vmess.example.com",
        path: "/ws",
        ps: "VMess HK",
      }),
    ).toString("base64");

    const uris = [
      `ss://${Buffer.from("aes-256-gcm:secret").toString("base64")}@2.2.2.2:8388#SS`,
      `vmess://${vmessPayload}`,
      "trojan://pass@3.3.3.3:443?sni=trojan.example.com&allowInsecure=1#Trojan",
      "hy2://pass@4.4.4.4:443?sni=hy2.example.com&insecure=1#Hy2",
      "tuic://uuid-3:pass@5.5.5.5:443?sni=tuic.example.com&congestion_control=bbr#TUIC",
    ];

    const parsed = uris.map((u) => parseProxyUri(u));
    expect(parsed.map((p) => p?.type)).toEqual(["ss", "vmess", "trojan", "hysteria2", "tuic"]);
  });

  test("decodes URL-safe base64 without padding", () => {
    const encoded = Buffer.from("vless://u@1.1.1.1:443#A").toString("base64url");
    expect(decodeBase64Flexible(encoded)).toBe("vless://u@1.1.1.1:443#A");
  });

  test("parses SS port 80 and percent-encoded credentials", () => {
    const p80 = parseProxyUri(
      `ss://${Buffer.from("aes-256-gcm:secret").toString("base64")}@1.2.3.4:80#SS80`,
    );
    expect(p80?.port).toBe(80);

    const p80Slash = parseProxyUri(
      `ss://${Buffer.from("aes-256-gcm:secret").toString("base64")}@1.2.3.4:80/?plugin=obfs#SS80Slash`,
    );
    expect(p80Slash?.port).toBe(80);

    const encodedCreds = parseProxyUri("ss://aes-256-gcm%3Asecret@1.2.3.4:8388#SS2022");
    expect(encodedCreds?.cipher).toBe("aes-256-gcm");
    expect(encodedCreds?.password).toBe("secret");
    expect(encodedCreds?.port).toBe(8388);
  });

  test("preserves user:pass credentials for hysteria2 and trojan URIs", () => {
    const hy2 = parseHysteria2Uri("hy2://user:pass@4.4.4.4:443#Hy2Auth");
    expect(hy2?.password).toBe("user:pass");

    const trojan = parseTrojanUri("trojan://p1:p2@3.3.3.3:443#TrojanColon");
    expect(trojan?.password).toBe("p1:p2");
  });
});

describe("ACL4SSR rules parsing", () => {
  test("parses custom_proxy_group and ruleset entries from INI", () => {
    const ini = [
      "; comment",
      "custom_proxy_group=Proxy`select`[]DIRECT`.*",
      "ruleset=Proxy,clash-domain:https://example.com/domain.yaml",
      "ruleset=DIRECT,[]FINAL",
    ].join("\n");

    const { groups, rulesets } = parseAclIni(ini);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.name).toBe("Proxy");
    expect(rulesets).toHaveLength(2);
  });

  test("parses single-comma interval and load-balance strategy without treating them as filters", () => {
    const ini = [
      "custom_proxy_group=Auto`url-test`.*`http://www.gstatic.com/generate_204`300,5",
      "custom_proxy_group=LB`load-balance`.*`http://www.gstatic.com/generate_204`300,5`consistent-hashing",
    ].join("\n");

    const { groups } = parseAclIni(ini);
    expect(groups[0]?.interval).toBe(300);
    expect(groups[0]?.filters).toEqual([".*"]);
    expect(groups[1]?.interval).toBe(300);
    expect(groups[1]?.strategy).toBe("consistent-hashing");
    expect(groups[1]?.filters).toEqual([".*"]);

    const yaml = buildClashYaml(
      [{ name: "HK", type: "vless", server: "1.1.1.1", port: 443, uuid: "u", udp: true }],
      groups,
      [],
    );
    expect(yaml).toContain('"strategy":"consistent-hashing"');
    expect(yaml).toContain('"proxies":["HK"]');
  });

  test("parses clash-domain and clash-ipcidr lines including YAML payload items", () => {
    expect(parseRulesetLine("payload:", "Proxy", "domain")).toBeNull();
    expect(parseRulesetLine("  - '+.openai.com'", "Proxy", "domain")).toBe(
      "DOMAIN-SUFFIX,openai.com,Proxy",
    );
    expect(parseRulesetLine("example.com", "Proxy", "domain")).toBe("DOMAIN,example.com,Proxy");
    expect(parseRulesetLine("  - '1.1.1.0/24'", "Proxy", "ipcidr")).toBe(
      "IP-CIDR,1.1.1.0/24,Proxy,no-resolve",
    );
    expect(parseRulesetLine("2001:db8::/32", "Proxy", "ipcidr")).toBe(
      "IP-CIDR6,2001:db8::/32,Proxy,no-resolve",
    );
    expect(parseRulesetLine("  - '+.google.com' # Google", "Proxy", "domain")).toBe(
      "DOMAIN-SUFFIX,google.com,Proxy",
    );
    expect(parseRulesetLine("  - 1.1.1.0/24 # CF", "Proxy", "ipcidr")).toBe(
      "IP-CIDR,1.1.1.0/24,Proxy,no-resolve",
    );
    expect(parseRulesetLine("IP-ASN,13335,no-resolve", "Proxy", "classic")).toBe(
      "IP-ASN,13335,Proxy,no-resolve",
    );
  });
});

describe("buildClashYaml", () => {
  test("emits empty arrays instead of null", () => {
    const yaml = buildClashYaml([], [], []);
    expect(yaml).toContain("proxies: []");
    expect(yaml).toContain("proxy-groups: []");
    expect(yaml).toContain("rules: []");
  });

  test("trims rule whitespace, ignores comment lines, and accepts proxy names and Mihomo targets", () => {
    const yaml = buildClashYaml(
      [{ name: "[Sub] HK", type: "vless", server: "1.1.1.1", port: 443, uuid: "u", udp: true }],
      [],
      [
        "# OpenAI direct comment",
        "DOMAIN-SUFFIX, openai.com, DIRECT",
        "DOMAIN-SUFFIX, example.com, [Sub] HK",
        "DOMAIN-SUFFIX, ad.com, REJECT-DROP",
        "DOMAIN-SUFFIX, bypass.com, PASS",
      ],
    );
    expect(yaml).not.toContain("# OpenAI direct comment");
    expect(yaml).toContain('"DOMAIN-SUFFIX,openai.com,DIRECT"');
    expect(yaml).toContain('"DOMAIN-SUFFIX,example.com,[Sub] HK"');
    expect(yaml).toContain('"DOMAIN-SUFFIX,ad.com,REJECT-DROP"');
    expect(yaml).toContain('"DOMAIN-SUFFIX,bypass.com,PASS"');
  });

  test("only allows no-resolve on IP/GEOIP rules and validates IP-ASN and part counts", () => {
    const yaml = buildClashYaml(
      [],
      [],
      [
        "IP-CIDR,10.0.0.0/8,DIRECT,no-resolve",
        "GEOIP,CN,DIRECT,no-resolve",
        "IP-ASN,13335,DIRECT,no-resolve",
        "DOMAIN-SUFFIX,example.com,DIRECT,no-resolve",
        "DST-PORT,443,DIRECT,no-resolve",
        "DOMAIN-SUFFIX,DIRECT",
        "DOMAIN-SUFFIX,,DIRECT",
        "IP-CIDR,DIRECT,no-resolve",
        "MATCH,extra,DIRECT",
        "MATCH,DIRECT",
      ],
    );
    expect(yaml).toContain('"IP-CIDR,10.0.0.0/8,DIRECT,no-resolve"');
    expect(yaml).toContain('"GEOIP,CN,DIRECT,no-resolve"');
    expect(yaml).toContain('"IP-ASN,13335,DIRECT,no-resolve"');
    expect(yaml).toContain('"MATCH,DIRECT"');
    expect(yaml).not.toContain("example.com");
    expect(yaml).not.toContain("DST-PORT,443");
    expect(yaml).not.toContain('"DOMAIN-SUFFIX,DIRECT"');
    expect(yaml).not.toContain('"DOMAIN-SUFFIX,,DIRECT"');
    expect(yaml).not.toContain('"IP-CIDR,DIRECT,no-resolve"');
    expect(yaml).not.toContain('"MATCH,extra,DIRECT"');
  });
});

describe("validateExternalUrl", () => {
  test("rejects non-HTTP(S) schemes and private/loopback/metadata targets", () => {
    const rejected = [
      "file:///etc/passwd",
      "ftp://example.com/a",
      "http://localhost:3000/sub",
      "http://127.0.0.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://192.168.1.1/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
    ];
    for (const url of rejected) {
      expect(validateExternalUrl(url)).toBeNull();
    }
    expect(validateExternalUrl("https://example.com/sub")).not.toBeNull();
  });
});

describe("isLoopbackIp", () => {
  test("detects IPv4, IPv6, and IPv4-mapped loopback addresses", () => {
    for (const ip of ["127.0.0.1", "127.0.0.2", "::1", "[::1]", "::ffff:127.0.0.1", "::ffff:7f00:1"]) {
      expect(isLoopbackIp(ip)).toBe(true);
    }
    for (const ip of ["192.168.1.1", "10.0.0.1", "8.8.8.8", "::ffff:192.168.1.1", ""]) {
      expect(isLoopbackIp(ip)).toBe(false);
    }
  });
});
