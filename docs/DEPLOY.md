# QuickBite Production Deployment Guide (AWS `ap-south-2` Hyderabad + EC2 + Caddy)

This runbook deploys QuickBite onto an **Ubuntu 24.04 EC2 instance** in **AWS Asia Pacific (Hyderabad) `ap-south-2`** using Docker Compose (`infra/docker-compose.prod.yml`), automatic HTTPS via Caddy (`quickbite-in.duckdns.org`), Amazon DynamoDB, Amazon S3, Amazon SNS, and AWS SSM Parameter Store.

> [!IMPORTANT]
> Never commit `.env`, DuckDNS tokens, or static AWS keys (`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`). Production EC2 containers obtain temporary AWS credentials solely through **IMDSv2 (`HttpPutResponseHopLimit=2`)** and an attached **IAM Instance Profile**.

---

## Step 1: Enable `ap-south-2` (Hyderabad) & Verify Instance Availability

1. Open the AWS Console → **Account** (top-right menu) → **AWS Regions** → enable **Asia Pacific (Hyderabad) `ap-south-2`** (status shows *Enabled*).
2. Confirm `t3.small` availability in `ap-south-2`:
   ```bash
   aws ec2 describe-instance-type-offerings \
     --location-type availability-zone \
     --filters Name=instance-type,Values=t3.small \
     --region ap-south-2 \
     --output table
   ```

---

## Step 2: Create S3 Media Bucket (Block Public Access ON) & Apply CORS

QuickBite keeps **Block All Public Access ON** (`media_repository.py` issues short-lived SigV4 Presigned POST uploads limited to `image/*`, `<= 5 MB`, and reads via Presigned GET URLs).

1. Create the globally unique bucket (`<ACCOUNT_ID>` = your 12-digit AWS account ID):
   ```bash
   aws s3api create-bucket \
     --bucket quickbite-media-<ACCOUNT_ID> \
     --region ap-south-2 \
     --create-bucket-configuration LocationConstraint=ap-south-2

   aws s3api put-public-access-block \
     --bucket quickbite-media-<ACCOUNT_ID> \
     --public-access-block-configuration \
       "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"
   ```
2. Apply browser upload CORS rules from [infra/aws/s3-cors.json](../infra/aws/s3-cors.json):
   ```bash
   aws s3api put-bucket-cors \
     --bucket quickbite-media-<ACCOUNT_ID> \
     --cors-configuration file://infra/aws/s3-cors.json
   ```

---

## Step 3: Create Least-Privilege IAM Policy & EC2 Role

1. Copy [infra/aws/iam-ec2-policy.json](../infra/aws/iam-ec2-policy.json) and substitute `<REGION>` (`ap-south-2`), `<ACCOUNT_ID>`, and `<RESOURCE_PREFIX>` (`quickbite`). Notice it intentionally grants **no** `dynamodb:Scan` and **no** `dynamodb:CreateTable`.
2. Create the IAM Policy and Role (`QuickBiteEC2Role`), and attach **both** the custom runtime policy **and** the AWS-managed `AmazonSSMManagedInstanceCore` policy (for Session Manager shell access with port 22 closed):
   ```bash
   aws iam create-policy \
     --policy-name QuickBiteEC2RuntimePolicy \
     --policy-document file://iam-ec2-policy.rendered.json

   aws iam create-role \
     --role-name QuickBiteEC2Role \
     --assume-role-policy-document '{
       "Version":"2012-10-17",
       "Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]
     }'

   aws iam attach-role-policy \
     --role-name QuickBiteEC2Role \
     --policy-arn arn:aws:iam::<ACCOUNT_ID>:policy/QuickBiteEC2RuntimePolicy

   aws iam attach-role-policy \
     --role-name QuickBiteEC2Role \
     --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore

   aws iam create-instance-profile --instance-profile-name QuickBiteEC2Profile
   aws iam add-role-to-instance-profile \
     --instance-profile-name QuickBiteEC2Profile \
     --role-name QuickBiteEC2Role
   ```
3. (Optional SNS email alerts) Create the SNS topic and subscribe an email endpoint:
   ```bash
   aws sns create-topic --name quickbite-order-events --region ap-south-2
   aws sns subscribe \
     --topic-arn arn:aws:sns:ap-south-2:<ACCOUNT_ID>:quickbite-order-events \
     --protocol email \
     --notification-endpoint ops@example.com \
     --region ap-south-2
   ```

---

## Step 4: Launch Ubuntu 24.04 EC2 Instance (`t3.small`, IMDSv2 Hop Limit = 2)

1. **AMI:** Ubuntu Server 24.04 LTS (HVM, SSD, `x86_64`).
2. **Instance type:** `t3.small` (2 vCPU, 2 GiB RAM).
3. **Storage:** **20 GB `gp3`** root volume (minimum 16–20 GB recommended for Docker image layers and build cache).
4. **IAM instance profile:** `QuickBiteEC2Profile`.
5. **Security Group inbound rules ONLY:**
   - `80/tcp` from `0.0.0.0/0` (HTTP → HTTPS redirect & ACME HTTP-01)
   - `443/tcp` from `0.0.0.0/0` (HTTPS & WSS)
   - `443/udp` from `0.0.0.0/0` (HTTP/3 QUIC)
   - **Port 22 CLOSED** — connect strictly via **AWS Systems Manager Session Manager**.
6. **Metadata options (critical for Docker → IMDSv2):**
   - **IMDSv2 Required** (`HttpTokens=required`)
   - **Metadata response hop limit = `2`** (`HttpPutResponseHopLimit=2`) so containers behind the Docker bridge network can fetch STS credentials from `169.254.169.254`.

---

## Step 5: Allocate Elastic IP & Point DuckDNS (`quickbite-in.duckdns.org`)

1. Allocate an **Elastic IP** in `ap-south-2` and associate it with the EC2 instance.
2. Log in to DuckDNS and point **`quickbite-in.duckdns.org`** to that Elastic IP (keep your DuckDNS token strictly outside git; optionally store it only in EC2 `.env`).
3. Verify DNS propagation before Caddy requests TLS certificates:
   ```bash
   dig +short quickbite-in.duckdns.org
   ```

---

## Step 6: Store `JWT_SECRET_KEY` in AWS SSM Parameter Store

Run from your admin workstation:

```bash
aws ssm put-parameter \
  --name "/quickbite/jwt-secret-key" \
  --type SecureString \
  --value "$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))')" \
  --region ap-south-2
```

Flask reads `SSM_JWT_SECRET_PARAM=/quickbite/jwt-secret-key` cleanly at boot (`backend/app/__init__.py`).

---

## Step 7: Bootstrap EC2, Clone Repo & Configure `.env`

Connect via **AWS Session Manager**, then run:

```bash
git clone <your-repo-url> /opt/quickbite
cd /opt/quickbite
sudo bash infra/ec2-bootstrap.sh
```

Create production `.env` from `.env.prod.example`:

```bash
cp .env.prod.example .env
chmod 600 .env
# Edit SECRET_KEY, ACME_EMAIL, S3_MEDIA_BUCKET, SNS_ORDER_EVENTS_TOPIC_ARN (and optional DUCKDNS_TOKEN)
# Generate SECRET_KEY:
python3 -c 'import secrets; print(secrets.token_urlsafe(48))'
```

Verify `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` are **unset**.

---

## Step 8: Provision DynamoDB Tables From Admin Laptop (`ap-south-2`)

Because the EC2 runtime IAM policy intentionally denies `dynamodb:CreateTable`, run [infra/create_tables.py](../infra/create_tables.py) **from your admin laptop** using your admin AWS credentials (never on the EC2 instance):

```bash
python infra/create_tables.py --region ap-south-2 --prefix quickbite
```

*(Ensure `DYNAMODB_ENDPOINT_URL` is unset in your laptop shell so it targets AWS DynamoDB `ap-south-2`.)*

---

## Step 9: Deploy & Verify Health / Readiness Isolation

On the EC2 host (via Session Manager):

```bash
cd /opt/quickbite
bash infra/deploy.sh
```

Verify from the internet / your laptop:

```bash
# Public liveness check -> must return HTTP 200 {"status": "ok"}
curl -i https://quickbite-in.duckdns.org/api/health

# Internal readiness check -> MUST return HTTP 404 at Caddy edge
curl -i https://quickbite-in.duckdns.org/api/health/ready
```

Check internal readiness inside the EC2 host via Docker:

```bash
docker exec quickbite-flask-1 python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:5000/api/health/ready').read().decode())"
```

*(Once HTTPS works reliably, raise `Strict-Transport-Security` in [infra/Caddyfile.prod](../infra/Caddyfile.prod) from `max-age=300` to `max-age=31536000; includeSubDomains` and re-run `infra/deploy.sh`.)*

---

## Step 10: Onboard Real Restaurants & Verify Live Flows

Never run `infra/seed_db.py` or `dev_only` files against production. Instead:

1. Register a real `RESTAURANT` owner account on `https://quickbite-in.duckdns.org/register` (or via `/api/v1/auth/register`).
2. Import real non-`dev_only` restaurant JSON + real menu/cover photos via [infra/import_restaurant.py](../infra/import_restaurant.py) (which uploads directly via S3 Presigned POST under `menu/<restaurant_id>/`):
   ```bash
   python infra/import_restaurant.py \
     --base-url https://quickbite-in.duckdns.org \
     --email owner@yourkitchen.com \
     --file ./my-kitchen.json \
     --images ./my-kitchen-images/
   ```
3. Verify end-to-end in the browser across three separate tabs (`Customer`, `Restaurant Partner`, `Rider`):
   - Customer places COD order (confirm delivery radius `422` guard + freebie/fee math).
   - Kitchen receives real-time Socket.IO `order:created` ticket + chime, moves order `CONFIRMED` → `PREPARING` → `READY_FOR_PICKUP`.
   - Rider claims order atomically, streams live GPS (`PICKED_UP` → `DELIVERED`), and customer submits post-delivery star rating.
