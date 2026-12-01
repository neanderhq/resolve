// Publish's fixed Node migration profile reads the generated journal in ./drizzle.
// Resolve uses raw pg SQL; generation is scripts/generate-publish-migrations.mjs.
export default { out: './drizzle', dialect: 'postgresql' };
