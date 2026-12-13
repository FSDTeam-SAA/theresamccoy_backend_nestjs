# ADR-0006: AWS deployment topology

**Status:** Proposed (confirm with the client's AWS account and budget before Phase Q8)
**Date:** 2026-12-13
**Deciders:** Project owner; client (AWS account holder)

## Context
The owner chose AWS for production. Phase 5 of the proposal includes production deployment, domain/DNS, SSL, and
database backups with verified restore. There are seven deployable parts:
- 4 Next.js apps: website, bookkeeper, owner, admin
- the NestJS API
- the FastAPI AI service
- MongoDB

S3 is already used for files. The expected load is modest: hundreds to low thousands of users.

## Decision (proposed)
- **Compute:** one EC2 instance (start at t3.large) running Docker Compose with all six app containers, each with
  `restart: unless-stopped`. The AI service is reachable only on the private Docker network.
- **Edge:** an Application Load Balancer with ACM certificates; host-based routing to each app
  (`www.`, `app.`, `business.`, `admin.`, `api.`). The ALB has WebSocket support and stickiness on for `api.` (ADR-0005).
- **DNS:** Route 53 hosted zone for the client's domain.
- **Database:** MongoDB Atlas (M10) in the same AWS region, with VPC peering or private endpoint. Fallback: MongoDB on
  the EC2 host with an encrypted EBS volume.
- **Images:** GitHub Actions builds and pushes to ECR; deploy by SSM Run Command (`docker compose pull && up -d`).
- **Secrets:** SSM Parameter Store (SecureString), rendered into the env file at deploy time.
- **Backups:** Atlas continuous backup. If Mongo is self-hosted, a nightly `mongodump` to a versioned S3 bucket with
  a lifecycle rule. In both cases there is a restore runbook that has actually been run once.
- **Observability:** CloudWatch agent for container logs and host metrics; ALB health checks on `/health`.

## Options Considered

### Option A: EC2 + Docker Compose behind an ALB (proposed)
| Dimension | Assessment |
|---|---|
| Complexity | Low–medium |
| Cost | Roughly $90–150/month plus Atlas M10 |
| Scalability | Vertical first; move to ECS later without changing images |
| Team familiarity | High: the stack already runs in Docker locally |

### Option B: ECS Fargate services
**Pros:** no hosts to patch; per-service scaling. **Cons:** more setup (task definitions, service discovery); higher
baseline cost for seven services.

### Option C: Amplify/Vercel for the Next.js apps + EC2 for the API
**Pros:** CDN and preview deployments for the frontends. **Cons:** two platforms to run; server-side token refresh
and the internal API key cross the public internet.

## Trade-off Analysis
At this load, one well-sized host with Compose is the cheapest thing that meets the requirements. Because the images
are the same, moving to Fargate (Option B) later only changes how they are deployed.

## Consequences
- Easier: one place to deploy and debug; same Compose file as local.
- Harder: the single host is a single point of failure until the platform moves to ECS or a second instance; OS
  patching is ours.
- Revisit: move to ECS Fargate once traffic or uptime requirements grow.

## Action Items
1. [ ] Dockerfiles for the four Next.js apps (`output: 'standalone'`); fix the backend Dockerfile port.
2. [ ] Production Compose file, ALB/ACM/Route 53 runbook, SSM parameters list.
3. [ ] GitHub Actions → ECR → SSM deploy.
4. [ ] Backup + tested restore runbook.
