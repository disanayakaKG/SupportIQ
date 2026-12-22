<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

This project is already instrumented. To connect it, run this and approve the code it prints at [observe.nestjs.com/link](https://observe.nestjs.com/link) - signing up for free if you have no account:

```bash
$ npx @nestjs/observe link
```

It writes the app key and secret into `.env` and makes every `nest start` script (`start`, `start:dev`, `start:debug`) load it. In production, set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment instead.

Or do it by hand: create an application and an API key at [observe.nestjs.com](https://observe.nestjs.com), and set the pair as `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment the app runs in.

The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first - the whole dashboard over a busy service's data, with nothing to install.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observe](https://observe.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).

## Ticket real-time events

The REST API remains the source of truth for message persistence. Authenticated Socket.IO clients connect with `auth: { token: accessToken }`, then request `ticket:join` with `{ ticketId }`. The server validates the access token, current database session and organization membership, and the ticket assignment before joining the server-built `organization:{organizationId}:ticket:{ticketId}` room. Clients may send `ticket:leave` with the same ticket identifier.

The browser origin allow list comes from `WEBSOCKET_ALLOWED_ORIGINS`, a comma-separated list of exact origins. Local development defaults to `http://localhost:3001`; production must configure its allowed origins. The frontend server URL is configured with `NEXT_PUBLIC_SOCKET_URL` (default `http://localhost:3000`).

Events delivered to authorized room members:

- `ticket:message:new`: safe persisted message (`id`, `ticketId`, `senderType`, `body`, `createdAt`, `sender`).
- `ticket:status:updated`: `ticketId`, `previousStatus`, `newStatus`, `updatedAt`, and safe `updatedBy` id.
- `ticket:priority:updated`: `ticketId`, `previousPriority`, `newPriority`, and `updatedAt`.
- `ticket:assignment:updated`: `ticketId`, safe previous/new assignment records, and `updatedAt`.

The room join acknowledgement is `{ ok: true, ticketId }` or `{ ok: false, code, message }`. Access-token expiration disconnects the socket; logout and logout-all disconnect sockets for revoked session ids. Ticket rooms are revalidated periodically and before private broadcasts. REST remains usable during socket outages, and clients reload recent REST messages after reconnecting.

This deployment uses the in-process Socket.IO adapter. Multiple backend instances require a shared adapter (for example, the Socket.IO Redis adapter) so room broadcasts and socket management span instances.

## Local PostgreSQL and Redis with Docker Compose

Run these commands from the repository root. PostgreSQL Compose configuration references the existing external `supportiq_postgres_data` volume; it will fail safely if that volume does not already exist. Confirm the existing PostgreSQL container is stopped before starting the Compose PostgreSQL service, since both use port 5432 and the same data directory must never be mounted concurrently.

```powershell
$env:POSTGRES_PASSWORD = '<the password already used by your PostgreSQL instance>'
docker compose config --quiet
docker compose up -d postgres redis
docker compose ps
docker compose logs --tail 50 postgres redis
```

The backend running on the host should use `REDIS_URL=redis://127.0.0.1:6379`. A backend container on this Compose network should use `REDIS_URL=redis://redis:6379`. Configure `DATABASE_URL` with the existing PostgreSQL credentials; do not replace credentials or initialize a different database.

Use `docker compose stop` to stop services while preserving them, or `docker compose down` to remove the containers and network while retaining named volumes. Never use `docker compose down -v`: that removes named volumes, including persistent database data. The Compose Postgres password is supplied separately through `POSTGRES_PASSWORD`; do not put secrets in source control.

## Local RAG embeddings

Knowledge Base document ingestion and semantic search use local Ollama embeddings
(`all-minilm`, 384 dimensions). Install Ollama, run `ollama pull all-minilm`,
and start it with `ollama serve`. Configure `EMBEDDING_PROVIDER=ollama`,
`EMBEDDING_DIMENSIONS=384`, `OLLAMA_BASE_URL=http://localhost:11434`, and
`OLLAMA_EMBEDDING_MODEL=all-minilm` in the backend environment. No OpenAI key or
paid embedding API is required. Start Redis and enable
`RAG_PROCESSING_ENABLED=true` for BullMQ ingestion.

Apply the additive migration with `npx prisma migrate deploy` from this folder.
It retains legacy 1536-dimensional vectors and adds a nullable 384-dimensional
local vector column; existing documents can be reprocessed from the Knowledge
Base API without discarding legacy vectors before replacement succeeds. See
[`src/modules/knowledge-base/README.md`](src/modules/knowledge-base/README.md)
for setup and API details.
