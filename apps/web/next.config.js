/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@minea/types"],
  serverExternalPackages: [],
  async redirects() {
    const ws = "/orgs/:orgSlug/workspaces/:workspaceSlug";
    const legacy = `${ws}/strategy/reference-architectures`;
    return [
      // Older Blueprints URLs keep working after the move under Architecture.
      {
        source: `${legacy}/systems/:systemId`,
        destination: `${ws}/architecture/systems/:systemId`,
        permanent: false,
      },
      {
        source: legacy,
        has: [{ type: "query", key: "system", value: "1" }],
        destination: `${ws}/architecture/systems`,
        permanent: false,
      },
      {
        source: legacy,
        destination: `${ws}/architecture/reference`,
        permanent: false,
      },
      {
        source: `${legacy}/:patternId`,
        destination: `${ws}/architecture/reference/:patternId`,
        permanent: false,
      },
    ];
  },
};

module.exports = nextConfig;
