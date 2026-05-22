# Spec System

This document defines how specifications are written, versioned, and enforced in the AI-Native Game Creation Operating System.

## Purpose

The spec system ensures that every feature, module, and system in the platform is built from a single source of truth. All engineering work must trace back to a specification.

## Format

Every module in the platform must contain the following files in its directory:

| File | Required? | Description |
|------|-----------|-------------|
| mission.md | Yes | Goals and objectives of the module |
| architecture.md | Yes | Technical architecture and design decisions |
| tech-stack.md | Yes | Technology choices and dependencies |
| roadmap.md | Yes | Implementation timeline and milestones |
| workflows.md | No | Operational procedures and processes (if applicable) |
| testing.md | No | Testing strategies and approaches (if applicable) |
| INDEX.md | Yes | Index of files in the module (if the module contains submodules) |

## Versioning

Specifications are versioned using semantic versioning (MAJOR.MINOR.PATCH) aligned with the platform version.

- **MAJOR**: Incompatible spec changes that require major version bumps of the platform.
- **MINOR**: Backward-compatible spec changes that add new features or capabilities.
- **PATCH**: Backward-compatible spec changes that fix errors or clarify intent.

Every spec file MUST start with a header that includes:
- File description
- Document version
- Status (Draft, Review, Approved, Deprecated)
- Owner (team or individual)
- Last updated date

Example header:
```
# Spec File Title

**Document Version:** 1.0.0  
**Status:** Approved  
**Owner:** Platform Architecture Team  
**Last Updated:** 2026-05-20
```

## Enforcement

The spec system is enforced through:

1. **CI Validation**: A CI job runs on every pull request to validate that:
   - Every modified or added module has the required spec files.
   - Spec files are correctly formatted and contain the required sections.
   - Changes to specs do not break existing dependencies (checked via dependency graph).
   - Event topology and service topology are updated consistently.

2. **Spec Lint**: A spec linting tool checks for:
   - Required header fields
   - Markdown formatting standards
   - Internal link validity
   - Cross-reference consistency

3. **Change Control**: 
   - All changes to specs must go through a pull request review process.
   - Reviews must include at least one architect from the Platform Architecture Team.
   - For cross-cutting changes, reviews must include owners of affected modules.

## Dependency Management

Changes to specs must be made in dependency order:
1. Update the spec of the dependency first.
2. Then update the spec of the dependent module.
3. The CI system will enforce this by checking the dependency graph.

## Deprecation

When a spec is deprecated:
1. The status is changed to "Deprecated".
2. A deprecation notice is added at the top of the file explaining:
   - Why it is deprecated
   - What spec replaces it (if applicable)
   - Timeline for removal
3. Deprecated specs are retained for reference but are not enforced in new work.

## Related Specifications

- [module-ownership.md](./module-ownership.md): Defines ownership of each module.
- [dependency-graph.md](./dependency-graph.md): Defines the module dependency tree.
- [workflow-map.md](./workflow-map.md): Defines cross-system workflows.
- ADRs in the `adr/` directory: Record key architectural decisions.

## Compliance

A platform release is compliant if:
1. Every module in the release has all required spec files.
2. All spec files have status "Approved" (or "Deprecated" for deprecated specs).
3. The CI spec validation job passes.
4. The dependency graph is acyclic and all dependencies are satisfied.
5. Event and service topologies are updated to reflect the spec changes.

## Amendment Process

To amend a spec:
1. Create a pull request that modifies the spec file.
2. The pull request must include:
   - A clear description of the change and its rationale.
   - An update to the document version (following semantic versioning).
   - An update to the "Last Updated" date.
   - Any necessary updates to related specs (dependencies, dependents, topology documents).
3. The pull request must pass CI validation and receive approval from the Platform Architecture Team and the module owner.

---
*This spec is the source of truth for the spec system itself. Any changes to how specs are managed must be reflected in this document.*