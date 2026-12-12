# Deployment guide (Docker, VPS, GitHub Actions)

> Moved here from the main README so the README can stay focused on running and
> understanding the project. The content is unchanged apart from this note.
>
> - **Source of truth for CI/CD** is `.github/workflows/deploy.yml`: if a secret or
>   variable below disagrees with that file, the workflow wins.
> - **Ports:** local development uses `PORT=5001` (matches every frontend's
>   `.env`). The production container defaults to `PORT=5000` (see `Dockerfile`
>   and `deploy.yml`); use whichever your reverse proxy expects, and keep
>   `CORS_ORIGIN` set to the real frontend origins.
> - **Production start-up checks** (the API refuses to boot otherwise): unique
>   32+ character `ACCESS_TOKEN_SECRET` and `REFRESH_TOKEN_SECRET`, `MONGO_URI`,
>   explicit `CORS_ORIGIN` (no `*`), and `RECAPTCHA_SECRET`.
> - **New settings** since this guide was written: `TRUST_PROXY`, `INTERNAL_API_KEY`,
>   `RECAPTCHA_SECRET`, `REQUIRE_EMAIL_VERIFICATION`, `THROTTLE_*`, `AI_SERVICE_URL`.
>   See `.env.example`.
> - Run `npm run security:payloads` before installing dependencies on any new
>   machine or CI runner (it is already the first step of the workflow).

## Production Docker And Deployment Guide

This boilerplate is ready for two deployment styles:

1. Manual Docker deployment from your machine to Docker Hub and VPS.
2. Automatic CI/CD deployment with GitHub Actions, Docker Hub, and VPS.

The deployment files are:

| File                           | Purpose                                                     |
| ------------------------------ | ----------------------------------------------------------- |
| `Dockerfile`                   | Builds the production NestJS image                          |
| `.dockerignore`                | Keeps Docker build context small and secure                 |
| `docker-compose.yml`           | Runs the API container locally or on a server               |
| `.github/workflows/deploy.yml` | CI/CD pipeline for build, test, Docker push, and VPS deploy |
| `.env.example`                 | Example env values for local, Docker, and production        |

## Dockerfile Explanation

The `Dockerfile` uses a production-friendly multi-stage build:

| Stage             | What It Does                                  |
| ----------------- | --------------------------------------------- |
| `base`            | Sets Node.js 20 Alpine and app work directory |
| `deps`            | Installs all dependencies with `npm ci`       |
| `builder`         | Builds TypeScript into `dist`                 |
| `production-deps` | Installs only production dependencies         |
| `production`      | Runs the final app as a non-root user         |

Production benefits:

- Smaller final image
- Only compiled `dist` and production `node_modules` are copied
- Runs as `nestjs` user instead of root
- Built-in Docker healthcheck
- Uses `node dist/main.js` for production runtime

## Local Docker Run

Copy env first:

```bash
cp .env.example .env
```

Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Run API only, using your existing MongoDB or MongoDB Atlas:

```bash
docker compose up -d --build app
```

Run API with local MongoDB container:

```bash
docker compose --profile local up -d --build
```

If you use the compose MongoDB service, set this in `.env`:

```env
MONGO_URI=mongodb://mongo:27017/nestjs_boilerplate
```

Useful Docker commands:

```bash
# check containers
docker compose ps

# see API logs
docker compose logs -f app

# stop app
docker compose down

# stop app and remove local MongoDB volume
docker compose --profile local down -v
```

## Docker Hub Manual Build And Push

Use this when you want to build and push manually before setting up CI/CD.

1. Login to Docker Hub:

```bash
docker login
```

2. Build image:

```bash
docker build -t your-dockerhub-username/nestjs-boilerplate-mongodb:latest .
```

3. Push image:

```bash
docker push your-dockerhub-username/nestjs-boilerplate-mongodb:latest
```

4. Optional version tag:

```bash
docker tag your-dockerhub-username/nestjs-boilerplate-mongodb:latest your-dockerhub-username/nestjs-boilerplate-mongodb:v1
docker push your-dockerhub-username/nestjs-boilerplate-mongodb:v1
```

## VPS Requirements

Your VPS needs:

- Ubuntu server recommended
- Docker installed
- Docker Compose plugin installed
- A deployment user with Docker permission
- Port `5000` open, or your custom `APP_PORT`
- MongoDB Atlas URI or another production MongoDB URI

Install Docker on Ubuntu VPS:

```bash
sudo apt update
sudo apt install -y ca-certificates curl gnupg
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

Allow your deploy user to run Docker:

```bash
sudo usermod -aG docker $USER
newgrp docker
docker version
docker compose version
```

Open firewall port if UFW is enabled:

```bash
sudo ufw allow 5000/tcp
sudo ufw status
```

## Manual VPS Docker Deploy

Use this if you do not want GitHub Actions yet.

1. SSH into VPS:

```bash
ssh your-user@your-server-ip
```

2. Create app folder:

```bash
sudo mkdir -p /opt/nestjs-boilerplate-mongodb
sudo chown -R $USER:$USER /opt/nestjs-boilerplate-mongodb
cd /opt/nestjs-boilerplate-mongodb
```

3. Create production `.env`:

```bash
nano .env
```

Minimum production `.env`:

```env
NODE_ENV=production
PORT=5000
APP_NAME=Your App Name
CORS_ORIGIN=https://your-frontend-domain.com
MONGO_URI=mongodb+srv://username:password@cluster/database
JWT_SECRET=strong-random-secret
JWT_EXPIRE=1h
BCRYPT_SALT_ROUNDS=10
ACCESS_TOKEN_SECRET=strong-random-access-secret
ACCESS_TOKEN_EXPIRES=7d
REFRESH_TOKEN_SECRET=strong-random-refresh-secret
REFRESH_TOKEN_EXPIRES=90d
DOCKER_IMAGE=your-dockerhub-username/nestjs-boilerplate-mongodb:latest
APP_PORT=5000
APP_CONTAINER_NAME=nestjs_boilerplate_api
```

4. Create `docker-compose.yml` on VPS:

```bash
nano docker-compose.yml
```

Paste this:

```yaml
services:
  app:
    image: ${DOCKER_IMAGE}
    container_name: ${APP_CONTAINER_NAME:-nestjs_boilerplate_api}
    restart: unless-stopped
    env_file:
      - .env
    ports:
      - '${APP_PORT:-5000}:${PORT:-5000}'
    networks:
      - backend_network
    healthcheck:
      test:
        [
          'CMD',
          'node',
          '-e',
          "fetch('http://127.0.0.1:' + (process.env.PORT || 5000)).then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))",
        ]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 30s

networks:
  backend_network:
    driver: bridge
```

5. Pull and run:

```bash
docker compose pull
docker compose up -d
docker compose ps
docker compose logs -f app
```

6. Test API:

```bash
curl http://your-server-ip:5000
```

## GitHub Actions CI/CD Deploy

The workflow file is:

```txt
.github/workflows/deploy.yml
```

It runs when you push to `main`, and you can also run it manually from GitHub Actions.

CI/CD flow:

1. Checkout code
2. Install dependencies
3. Run `npm run build`
4. Run `npm run lint`
5. Run `npm test`
6. Run `npm run test:e2e`
7. Build Docker image
8. Push image to Docker Hub with `latest` and commit SHA tags
9. SSH into VPS
10. Write production `.env`
11. Write production `docker-compose.yml`
12. Pull latest image
13. Restart container
14. Show container status

## GitHub Repository Secrets

Go to:

```txt
GitHub repository -> Settings -> Secrets and variables -> Actions -> Secrets
```

Add these required secrets:

| Secret                  | Example                     | Purpose                             |
| ----------------------- | --------------------------- | ----------------------------------- |
| `DOCKER_USERNAME`       | `saurav11sarkar`            | Docker Hub username                 |
| `DOCKER_PASSWORD`       | `dckr_pat_xxx`              | Docker Hub access token or password |
| `SERVER_HOST`           | `123.123.123.123`           | VPS IP or domain                    |
| `SERVER_USER`           | `root` or `deploy`          | VPS SSH user                        |
| `SERVER_SSH_KEY`        | private key content         | SSH private key                     |
| `SERVER_PORT`           | `22`                        | SSH port                            |
| `MONGO_URI`             | `mongodb+srv://...`         | Production MongoDB URI              |
| `CORS_ORIGIN`           | `https://your-frontend.com` | Allowed frontend origin             |
| `JWT_SECRET`            | strong random string        | JWT secret                          |
| `JWT_EXPIRE`            | `1h`                        | JWT expiry                          |
| `BCRYPT_SALT_ROUNDS`    | `10`                        | Password hash rounds                |
| `ACCESS_TOKEN_SECRET`   | strong random string        | Access token secret                 |
| `ACCESS_TOKEN_EXPIRES`  | `7d`                        | Access token expiry                 |
| `REFRESH_TOKEN_SECRET`  | strong random string        | Refresh token secret                |
| `REFRESH_TOKEN_EXPIRES` | `90d`                       | Refresh token expiry                |

Optional service secrets:

| Secret                       | When Needed                 |
| ---------------------------- | --------------------------- |
| `AWS_REGION`                 | File upload                 |
| `AWS_BUCKET_NAME`            | File upload                 |
| `AWS_ACCESS_KEY_ID`          | File upload outside an IAM role |
| `AWS_SECRET_ACCESS_KEY`      | File upload outside an IAM role |
| `EMAIL_HOST`                 | Email/OTP                   |
| `EMAIL_PORT`                 | Email/OTP                   |
| `EMAIL_ADDRESS`              | Email/OTP                   |
| `EMAIL_PASS`                 | Email/OTP                   |
| `EMAIL_FROM`                 | Email/OTP                   |
| `EMAIL_TO`                   | Admin email routing         |
| `ADMIN_EMAIL`                | Admin email routing         |
| `STRIPE_PUBLISHABLE_KEY`     | Stripe payments             |
| `STRIPE_SECRET_KEY`          | Stripe payments             |
| `STRIPE_WEBHOOK_SECRET`      | Stripe webhook              |
| `STRIPE_PLATFORM_ACCOUNT_ID` | Stripe Connect/platform use |
| `GOOGLE_CLIENT_ID`           | Google OAuth                |
| `GOOGLE_CLIENT_SECRET`       | Google OAuth                |
| `FRONTEND_URL`               | Frontend redirect/config    |
| `BACKEND_URL`                | Backend public URL          |

## GitHub Repository Variables

Go to:

```txt
GitHub repository -> Settings -> Secrets and variables -> Actions -> Variables
```

Recommended variables:

| Variable             | Example                   | Purpose                     |
| -------------------- | ------------------------- | --------------------------- |
| `DOCKER_IMAGE_NAME`  | `my-project-backend`      | Docker Hub image repo name  |
| `APP_DIR`            | `/opt/my-project-backend` | VPS deployment folder       |
| `APP_PORT`           | `5000`                    | Public VPS port             |
| `CONTAINER_PORT`     | `5000`                    | Internal NestJS port        |
| `APP_NAME`           | `My Project API`          | Swagger/health display name |
| `APP_CONTAINER_NAME` | `my_project_api`          | Docker container name       |
| `AWS_UPLOAD_FOLDER`  | `uploads`                 | S3 object-key prefix        |
| `EMAIL_SENDER_NAME`  | `My Project`              | Email sender display name   |

## SSH Key Setup For CI/CD

On your local machine:

```bash
ssh-keygen -t ed25519 -C "github-actions-deploy" -f github-actions-deploy
```

This creates:

```txt
github-actions-deploy
github-actions-deploy.pub
```

Add public key to VPS:

```bash
ssh-copy-id -i github-actions-deploy.pub your-user@your-server-ip
```

Or manually append `github-actions-deploy.pub` content into:

```txt
~/.ssh/authorized_keys
```

Add private key content to GitHub secret:

```txt
SERVER_SSH_KEY
```

Test SSH:

```bash
ssh -i github-actions-deploy your-user@your-server-ip
```

## Docker Hub Setup

1. Create Docker Hub account.
2. Create repository, for example `my-project-backend`.
3. Create Docker Hub access token:

```txt
Docker Hub -> Account Settings -> Personal access tokens -> Generate new token
```

4. Add these GitHub secrets:

```txt
DOCKER_USERNAME=your-dockerhub-username
DOCKER_PASSWORD=your-dockerhub-access-token
```

5. Add GitHub variable:

```txt
DOCKER_IMAGE_NAME=my-project-backend
```

The final image will be:

```txt
your-dockerhub-username/my-project-backend:latest
your-dockerhub-username/my-project-backend:<github-commit-sha>
```

## CI/CD Deploy Steps

After secrets and variables are ready:

1. Commit changes:

```bash
git add .
git commit -m "setup production docker cicd"
```

2. Push to `main`:

```bash
git push origin main
```

3. Open GitHub Actions:

```txt
GitHub repository -> Actions -> CI/CD Docker Deploy
```

4. Wait for all jobs to pass.
5. Open your API:

```txt
http://your-server-ip:5000
http://your-server-ip:5000/api/docs
```

## Manual Rollback

GitHub Actions pushes an image with commit SHA. To rollback:

1. SSH into VPS:

```bash
ssh your-user@your-server-ip
cd /opt/nestjs-boilerplate-mongodb
```

2. Edit `.env`:

```bash
nano .env
```

Change:

```env
DOCKER_IMAGE=your-dockerhub-username/your-image:old-commit-sha
```

3. Restart:

```bash
docker compose pull
docker compose up -d
docker compose ps
```

## Production Checklist

Before real production launch:

- Use MongoDB Atlas or managed MongoDB
- Set `NODE_ENV=production`
- Replace all `change-me-*` secrets
- Use long random JWT secrets
- Set exact `CORS_ORIGIN`, not `*`
- Configure AWS S3 only if uploads are used
- Configure email only if OTP/mail is used
- Configure Stripe only if payments are used
- Keep `.env` out of Git
- Add all required GitHub secrets
- Add Docker Hub access token, not your main password
- Make sure VPS Docker is installed
- Open only required firewall ports
- Put Nginx or another reverse proxy in front for domain and HTTPS
- Run `npm run build`, `npm run lint`, `npm test`, and `npm run test:e2e`

## Common Deployment Commands

On VPS:

```bash
# go to app folder
cd /opt/nestjs-boilerplate-mongodb

# check status
docker compose ps

# check logs
docker compose logs -f app

# restart app
docker compose restart app

# pull latest image and restart
docker compose pull
docker compose up -d

# remove unused images
docker image prune -f
```

## Troubleshooting

Docker permission error:

```bash
sudo usermod -aG docker $USER
newgrp docker
```

Port already in use:

```bash
sudo lsof -i :5000
sudo kill -9 <PID>
```

Container keeps restarting:

```bash
docker compose logs -f app
```

MongoDB connection fails:

- Check `MONGO_URI`
- Check Atlas IP whitelist
- Check database username/password
- If using Docker MongoDB, use `mongodb://mongo:27017/nestjs_boilerplate`

GitHub Actions SSH fails:

- Check `SERVER_HOST`
- Check `SERVER_USER`
- Check `SERVER_PORT`
- Check `SERVER_SSH_KEY`
- Make sure public key is in VPS `~/.ssh/authorized_keys`

Docker Hub push fails:

- Check `DOCKER_USERNAME`
- Use Docker Hub access token in `DOCKER_PASSWORD`
- Check `DOCKER_IMAGE_NAME`
