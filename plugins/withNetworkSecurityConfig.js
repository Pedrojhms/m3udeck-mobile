/**
 * Config plugin: injeta network_security_config.xml no build Android e
 * referencia ele no AndroidManifest (android:networkSecurityConfig), além
 * de gravar android:usesCleartextTraffic="true" no manifest principal.
 *
 * Política: LAN-first — cleartext HTTP permitido (o Gateway/BFF do M3UDeck
 * serve em http:// na rede local). O escopo fino por domínio fica a cargo
 * do app; aqui o base-config libera cleartext para todo o tráfego.
 */
const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const NETWORK_SECURITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<!-- M3UDeck Mobile: LAN-first. O Gateway/BFF serve HTTP na rede local,
     então cleartext é permitido. Restrinja por domínio se o app passar
     a falar com hosts externos em um futuro. -->
<network-security-config>
  <base-config cleartextTrafficPermitted="true" />
</network-security-config>
`;

const withNetworkSecurityConfig = (config) => {
  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const resXmlDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml'
      );
      fs.mkdirSync(resXmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(resXmlDir, 'network_security_config.xml'),
        NETWORK_SECURITY_CONFIG_XML,
        'utf8'
      );
      return cfg;
    },
  ]);

  return withAndroidManifest(config, async (cfg) => {
    cfg.modResults.manifest.$['android:networkSecurityConfig'] =
      '@xml/network_security_config';
    cfg.modResults.manifest.$['android:usesCleartextTraffic'] = 'true';
    return cfg;
  });
};

module.exports = withNetworkSecurityConfig;