# Deployment — Architecture

## Overview

The deployment architecture is built on Kubernetes (GKE), Helm, ArgoCD (GitOps), and GitHub Actions. Every production change flows through a single, auditable pipeline. No human has `kubectl apply` access to production outside of a declared break-glass procedure.

---

## 1. Kubernetes Cluster Topology

### 1.1 Cluster Configuration

| Parameter | Value |
|---|---|
| Kubernetes version | 1.29 (GKE Rapid channel, auto-upgraded within 2 weeks of patch release) |
| Cluster type | Regional (us-east1) — control plane replicated across 3 zones |
| Network | GKE VPC-native, private cluster |
| Control plane access | Authorized networks only (VPN CIDR: 10.200.0.0/16) |
| Workload Identity | Enabled (replaces service account key files) |
| Binary Authorization | Enabled (only images signed by the CI pipeline are admittable) |
| Release channel | Rapid (to stay within 2 minor versions of upstream Kubernetes) |

### 1.2 Availability Zones

The cluster spans three GCP zones within `us-east1`:

| Zone | Role |
|---|---|
| `us-east1-a` | Primary zone — all system components prefer this zone |
| `us-east1-b` | Secondary zone |
| `us-east1-c` | Tertiary zone |

Node pools use `topologySpreadConstraints` with `maxSkew: 1` and `topologyKey: topology.kubernetes.io/zone` to ensure no zone has more than one extra node compared to any other zone.

### 1.3 Node Pools

#### Pool: `general`

```yaml
name: general
machine_type: n2-standard-4        # 4 vCPU, 16 GB RAM
min_node_count: 5                  # per zone (total: 15 nodes minimum)
max_node_count: 50                 # per zone (total: 150 nodes maximum)
autoscaling: true
disk_type: pd-ssd
disk_size_gb: 100
image_type: COS_CONTAINERD
taints: []                         # no taints — default pool for most services
labels:
  pool: general
  workload-type: stateless
spot: false                        # on-demand only for reliability
```

**Hosts:** platform-core, game-builder, creator-economy, ingestion, monitoring, Vault, ArgoCD.

#### Pool: `sandbox`

```yaml
name: sandbox
machine_type: n2-standard-2        # 2 vCPU, 8 GB RAM
min_node_count: 0                  # per zone (scale to zero when no active games)
max_node_count: 200                # per zone (total: 600 nodes maximum)
autoscaling: true
disk_type: pd-balanced
disk_size_gb: 50
image_type: COS_CONTAINERD
taints:
  - key: workload-type
    value: sandbox
    effect: NoSchedule
labels:
  pool: sandbox
  workload-type: sandbox
spot: false                        # on-demand for predictable latency
```

**Hosts:** Game sandbox containers exclusively. Tainted so that no other workload accidentally schedules here.

#### Pool: `multiplayer`

```yaml
name: multiplayer
machine_type: c2-standard-4       # 4 vCPU, 16 GB RAM (compute-optimized for low latency)
min_node_count: 0                  # per zone
max_node_count: 50                 # per zone (total: 150 nodes)
autoscaling: true
disk_type: pd-ssd
disk_size_gb: 100
image_type: COS_CONTAINERD
taints:
  - key: workload-type
    value: multiplayer
    effect: NoSchedule
labels:
  pool: multiplayer
  workload-type: multiplayer
spot: false
```

**Hosts:** Agones game servers, matchmaking service, relay servers.

#### Pool: `gpu`

```yaml
name: gpu
machine_type: a2-highgpu-1g       # 12 vCPU, 85 GB RAM, 1× NVIDIA A100 40GB
min_node_count: 0                  # per zone (scale to zero when no AI jobs)
max_node_count: 10                 # per zone (total: 30 GPU nodes maximum)
autoscaling: true
disk_type: pd-ssd
disk_size_gb: 200
image_type: COS_CONTAINERD
taints:
  - key: nvidia.com/gpu
    value: "true"
    effect: NoSchedule
labels:
  pool: gpu
  workload-type: ai
spot: false                        # on-demand — GPU spot has high preemption rate
accelerators:
  - type: nvidia-a100-80gb
    count: 1
```

**Hosts:** AI generation workers (image, audio, code generation), ML model inference pods.

---

## 2. Namespace Strategy

All Kubernetes workloads are isolated into namespaces by functional domain. Each namespace has a `ResourceQuota` and default `LimitRange`.

| Namespace | Workloads | `ResourceQuota` CPU | `ResourceQuota` Memory |
|---|---|---|---|
| `platform-core` | Auth service, API gateway, config service | 20 cores | 40 Gi |
| `game-builder` | Game builder API, asset pipeline, template engine | 30 cores | 60 Gi |
| `game-engine` | Game engine API, physics service | 40 cores | 80 Gi |
| `sandbox` | Per-game sandbox containers | 800 cores | 1600 Gi |
| `multiplayer` | Agones, matchmaking, relay | 200 cores | 400 Gi |
| `ai-systems` | AI orchestrator, generation workers | 80 cores + 10 GPUs | 200 Gi |
| `creator-economy` | Marketplace, billing, wallet | 10 cores | 20 Gi |
| `ingestion` | GitHub ingestion workers | 20 cores | 40 Gi |
| `monitoring` | Prometheus, Grafana, Loki, Jaeger, Alertmanager | 16 cores | 64 Gi |

### Default LimitRange (applied to all namespaces)

```yaml
apiVersion: v1
kind: LimitRange
metadata:
  name: default-limits
spec:
  limits:
    - type: Container
      default:
        cpu: "500m"
        memory: "512Mi"
      defaultRequest:
        cpu: "100m"
        memory: "128Mi"
      max:
        cpu: "8"
        memory: "16Gi"
```

---

## 3. Network Architecture

### 3.1 VPC Design

```
VPC: platform-vpc (10.0.0.0/8)
├── Subnet: gke-nodes (10.1.0.0/16)       ← GKE node IPs
│   ├── Secondary range: pods (10.2.0.0/14)
│   └── Secondary range: services (10.6.0.0/20)
├── Subnet: data (10.7.0.0/20)            ← Cloud SQL, Memorystore
└── Subnet: tooling (10.7.16.0/20)        ← Vault, Artifact Registry
```

### 3.2 Private Cluster

- GKE nodes have **no public IP addresses**. All node communication is intra-VPC only.
- The GKE control plane endpoint has `enablePrivateEndpoint: true` with authorized network CIDR `10.200.0.0/16` (VPN range).
- Egress: Cloud NAT attached to the `gke-nodes` subnet, static NAT IP for allowlisting by external APIs.

### 3.3 NetworkPolicies (Default-Deny)

Every namespace has a default-deny policy. Services must explicitly declare ingress and egress rules.

```yaml
# Default deny-all policy applied to every namespace at creation time
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny-all
spec:
  podSelector: {}          # applies to all pods in namespace
  policyTypes:
    - Ingress
    - Egress
```

Example: `platform-core` auth service allowlist:

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: auth-service-netpol
  namespace: platform-core
spec:
  podSelector:
    matchLabels:
      app: auth-service
  policyTypes:
    - Ingress
    - Egress
  ingress:
    - from:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: game-builder
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: game-engine
      ports:
        - protocol: TCP
          port: 8080       # gRPC
  egress:
    - to:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: monitoring   # allow metrics scrape
      ports:
        - protocol: TCP
          port: 9090
    - to:
        - ipBlock:
            cidr: 10.7.0.0/20   # Cloud SQL
      ports:
        - protocol: TCP
          port: 5432
    - ports:
        - protocol: UDP
          port: 53               # DNS
```

---

## 4. Helm Chart Structure

### 4.1 Repository Layout

```
platform/
└── charts/
    ├── auth-service/
    │   ├── Chart.yaml
    │   ├── values.yaml             ← base defaults (shared across envs)
    │   ├── values-dev.yaml
    │   ├── values-staging.yaml
    │   ├── values-prod.yaml
    │   └── templates/
    │       ├── deployment.yaml
    │       ├── service.yaml
    │       ├── hpa.yaml
    │       ├── pdb.yaml
    │       ├── networkpolicy.yaml
    │       ├── servicemonitor.yaml ← Prometheus scrape target
    │       └── _helpers.tpl
    └── {service-name}/
        └── ...
```

### 4.2 Chart.yaml Template

```yaml
apiVersion: v2
name: auth-service
description: Authentication and JWT validation service for the platform
type: application
version: 0.1.0             # Chart version — bumped on chart template changes
appVersion: "1.0.0"        # Application version — mirrors Docker image tag
dependencies: []
```

### 4.3 values.yaml Base Template

```yaml
# Base values — production-safe defaults
image:
  repository: us-east1-docker.pkg.dev/game-studio-prod/platform/auth-service
  tag: "latest"            # Overridden by ArgoCD image updater to SHA
  pullPolicy: IfNotPresent

replicaCount: 3            # Minimum replicas in production

resources:
  requests:
    cpu: "250m"
    memory: "256Mi"
  limits:
    cpu: "1000m"
    memory: "512Mi"

autoscaling:
  enabled: true
  minReplicas: 3
  maxReplicas: 50
  targetCPUUtilizationPercentage: 70

service:
  type: ClusterIP
  port: 8080
  metricsPort: 9090

podDisruptionBudget:
  enabled: true
  minAvailable: 2

livenessProbe:
  httpGet:
    path: /healthz/live
    port: 8080
  initialDelaySeconds: 10
  periodSeconds: 10
  failureThreshold: 3

readinessProbe:
  httpGet:
    path: /healthz/ready
    port: 8080
  initialDelaySeconds: 5
  periodSeconds: 5
  failureThreshold: 2

env:
  - name: ENVIRONMENT
    value: "production"
  - name: LOG_LEVEL
    value: "info"

envFromSecret:
  - secretName: auth-service-secrets  # mounted from Vault via External Secrets Operator

affinity:
  podAntiAffinity:
    requiredDuringSchedulingIgnoredDuringExecution:
      - labelSelector:
          matchLabels:
            app: auth-service
        topologyKey: "topology.kubernetes.io/zone"   # spread across zones

topologySpreadConstraints:
  - maxSkew: 1
    topologyKey: topology.kubernetes.io/zone
    whenUnsatisfiable: DoNotSchedule
    labelSelector:
      matchLabels:
        app: auth-service
```

---

## 5. Deployment Strategy

### 5.1 Standard: RollingUpdate (Stateless Services)

Applied to all stateless services except auth and game-engine (which use canary).

```yaml
# templates/deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ include "service.fullname" . }}
  namespace: {{ .Release.Namespace }}
  labels:
    {{- include "service.labels" . | nindent 4 }}
  annotations:
    deployment.kubernetes.io/revision: "{{ .Values.image.tag }}"
spec:
  replicas: {{ .Values.replicaCount }}
  selector:
    matchLabels:
      {{- include "service.selectorLabels" . | nindent 6 }}
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 25%          # At most 25% extra pods spun up during rollout
      maxUnavailable: 0%     # Zero pods taken down before new ones are Ready
                             # This is what guarantees zero-downtime
  template:
    metadata:
      labels:
        {{- include "service.selectorLabels" . | nindent 8 }}
      annotations:
        prometheus.io/scrape: "true"
        prometheus.io/port: "{{ .Values.service.metricsPort }}"
        prometheus.io/path: "/metrics"
    spec:
      serviceAccountName: {{ include "service.serviceAccountName" . }}
      securityContext:
        runAsNonRoot: true       # Enforced — containers must not run as root
        runAsUser: 65532         # distroless nonroot UID
        fsGroup: 65532
        seccompProfile:
          type: RuntimeDefault   # Apply default seccomp (syscall allowlist)
      terminationGracePeriodSeconds: 30   # 30s for in-flight requests to complete
      containers:
        - name: {{ .Chart.Name }}
          image: "{{ .Values.image.repository }}:{{ .Values.image.tag }}"
          imagePullPolicy: {{ .Values.image.pullPolicy }}
          ports:
            - name: http
              containerPort: 8080
              protocol: TCP
            - name: metrics
              containerPort: 9090
              protocol: TCP
          env:
            {{- toYaml .Values.env | nindent 12 }}
          envFrom:
            {{- range .Values.envFromSecret }}
            - secretRef:
                name: {{ .secretName }}
            {{- end }}
          resources:
            {{- toYaml .Values.resources | nindent 12 }}
          livenessProbe:
            {{- toYaml .Values.livenessProbe | nindent 12 }}
          readinessProbe:
            {{- toYaml .Values.readinessProbe | nindent 12 }}
          lifecycle:
            preStop:
              exec:
                # Sleep 5s to allow load balancer to deregister the pod
                # before the process receives SIGTERM
                command: ["/bin/sh", "-c", "sleep 5"]
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities:
              drop: ["ALL"]
      affinity:
        {{- toYaml .Values.affinity | nindent 8 }}
      topologySpreadConstraints:
        {{- toYaml .Values.topologySpreadConstraints | nindent 8 }}
```

### 5.2 Canary: ArgoCD Rollout (Auth, Game Engine)

For critical services, `apps/v1 Deployment` is replaced with `argoproj.io/v1alpha1 Rollout`.

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Rollout
metadata:
  name: auth-service
  namespace: platform-core
spec:
  replicas: 10
  selector:
    matchLabels:
      app: auth-service
  template:
    # ... identical to Deployment pod template above ...
  strategy:
    canary:
      # Traffic is split via Istio (or NGINX Ingress weight annotation)
      # progressDeadlineSeconds: total time before aborting
      progressDeadlineSeconds: 1800   # 30 min max rollout
      canaryService: auth-service-canary    # Kubernetes Service for canary pods
      stableService: auth-service-stable    # Kubernetes Service for stable pods
      trafficRouting:
        nginx:
          stableIngress: auth-service-ingress
      steps:
        # Step 1: Route 5% of traffic to canary pods
        - setWeight: 5
        # Step 2: Wait 5 minutes while observing metrics
        - pause: {duration: 5m}
        # Step 3: Automated analysis — abort if error rate > 1% or p99 > 500ms
        - analysis:
            templates:
              - templateName: auth-service-canary-analysis
            args:
              - name: canary-service
                value: auth-service-canary
        # Step 4: Increase to 25%
        - setWeight: 25
        # Step 5: Observe for 10 more minutes
        - pause: {duration: 10m}
        # Step 6: Second analysis check
        - analysis:
            templates:
              - templateName: auth-service-canary-analysis
            args:
              - name: canary-service
                value: auth-service-canary
        # Step 7: Promote to 100% (full rollout)
        - setWeight: 100

---
# AnalysisTemplate — defines automatic pass/fail criteria for canary
apiVersion: argoproj.io/v1alpha1
kind: AnalysisTemplate
metadata:
  name: auth-service-canary-analysis
  namespace: platform-core
spec:
  args:
    - name: canary-service
  metrics:
    - name: error-rate
      # Fail if canary error rate > 1% over the last 5 minutes
      successCondition: result[0] <= 0.01
      failureLimit: 1
      provider:
        prometheus:
          address: http://prometheus.monitoring.svc.cluster.local:9090
          query: |
            sum(rate(platform_auth_http_requests_total{service="{{args.canary-service}}",status_code=~"5.."}[5m]))
            /
            sum(rate(platform_auth_http_requests_total{service="{{args.canary-service}}"}[5m]))
    - name: p99-latency
      # Fail if canary p99 latency > 500ms
      successCondition: result[0] <= 0.5
      failureLimit: 1
      provider:
        prometheus:
          address: http://prometheus.monitoring.svc.cluster.local:9090
          query: |
            histogram_quantile(0.99, sum by(le) (
              rate(platform_auth_http_request_duration_seconds_bucket{service="{{args.canary-service}}"}[5m])
            ))
```

---

## 6. CI/CD Pipeline

### 6.1 GitHub Actions Pipeline (`.github/workflows/deploy.yml`)

```yaml
name: Build & Deploy

on:
  push:
    branches: [main]
    paths:
      - 'services/**'
      - 'platform/charts/**'

env:
  REGISTRY: us-east1-docker.pkg.dev
  PROJECT: game-studio-prod
  ARGOCD_SERVER: argocd.internal.game-studio.com

jobs:
  # ─── Stage 1: Determine changed services ───────────────────────────────────
  detect-changes:
    runs-on: ubuntu-latest
    outputs:
      services: ${{ steps.detect.outputs.services }}
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 2
      - id: detect
        run: |
          CHANGED=$(git diff --name-only HEAD~1 HEAD | grep '^services/' | cut -d/ -f2 | sort -u | jq -Rsc 'split("\n")[:-1]')
          echo "services=$CHANGED" >> $GITHUB_OUTPUT

  # ─── Stage 2: Build Docker image ───────────────────────────────────────────
  build:
    needs: detect-changes
    runs-on: ubuntu-latest
    strategy:
      matrix:
        service: ${{ fromJson(needs.detect-changes.outputs.services) }}
    permissions:
      id-token: write    # Required for Workload Identity Federation
      contents: read
    steps:
      - uses: actions/checkout@v4

      - name: Authenticate to Google Cloud
        uses: google-github-actions/auth@v2
        with:
          workload_identity_provider: 'projects/123456789/locations/global/workloadIdentityPools/github/providers/github'
          service_account: 'ci-image-pusher@game-studio-prod.iam.gserviceaccount.com'

      - name: Configure Docker for Artifact Registry
        run: gcloud auth configure-docker us-east1-docker.pkg.dev --quiet

      - name: Set image tag
        id: tag
        run: echo "tag=${{ github.sha }}" >> $GITHUB_OUTPUT

      - name: Build Docker image (multi-stage)
        run: |
          docker build \
            --file services/${{ matrix.service }}/Dockerfile \
            --tag $REGISTRY/$PROJECT/platform/${{ matrix.service }}:${{ steps.tag.outputs.tag }} \
            --cache-from $REGISTRY/$PROJECT/platform/${{ matrix.service }}:latest \
            --build-arg BUILD_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ) \
            --build-arg VCS_REF=${{ github.sha }} \
            services/${{ matrix.service }}/

      - name: Run Trivy vulnerability scan
        uses: aquasecurity/trivy-action@0.19.0
        with:
          image-ref: '${{ env.REGISTRY }}/${{ env.PROJECT }}/platform/${{ matrix.service }}:${{ steps.tag.outputs.tag }}'
          format: 'sarif'
          output: 'trivy-results.sarif'
          exit-code: '1'              # Block pipeline on CRITICAL findings
          severity: 'CRITICAL,HIGH'
          ignore-unfixed: true        # Ignore CVEs with no available fix

      - name: Upload Trivy results to GitHub Security tab
        uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: 'trivy-results.sarif'

      - name: Push image to Artifact Registry
        run: |
          docker push $REGISTRY/$PROJECT/platform/${{ matrix.service }}:${{ steps.tag.outputs.tag }}
          # Also tag as latest for cache
          docker tag \
            $REGISTRY/$PROJECT/platform/${{ matrix.service }}:${{ steps.tag.outputs.tag }} \
            $REGISTRY/$PROJECT/platform/${{ matrix.service }}:latest
          docker push $REGISTRY/$PROJECT/platform/${{ matrix.service }}:latest

  # ─── Stage 3: Integration tests ────────────────────────────────────────────
  integration-tests:
    needs: build
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Authenticate to GKE (staging)
        uses: google-github-actions/get-gke-credentials@v2
        with:
          cluster_name: platform-staging
          location: us-east1
      - name: Run integration test suite
        run: |
          cd tests/integration
          go test ./... -v -timeout 10m -tags=integration

  # ─── Stage 4: GitOps image update (triggers ArgoCD sync) ───────────────────
  update-image-tag:
    needs: integration-tests
    runs-on: ubuntu-latest
    strategy:
      matrix:
        service: ${{ fromJson(needs.detect-changes.outputs.services) }}
    steps:
      - uses: actions/checkout@v4
        with:
          token: ${{ secrets.GITOPS_PAT }}   # PAT with write access to the gitops repo
          repository: game-studio/gitops

      - name: Update image tag in Helm values
        run: |
          # Update the image tag in the production values file
          yq e -i ".image.tag = \"${{ github.sha }}\"" \
            platform/charts/${{ matrix.service }}/values-prod.yaml
          git config user.email "ci@game-studio.com"
          git config user.name "CI Bot"
          git add platform/charts/${{ matrix.service }}/values-prod.yaml
          git commit -m "ci: update ${{ matrix.service }} image to ${{ github.sha }}"
          git push

  # ─── Stage 5: Health check verification ────────────────────────────────────
  verify-deployment:
    needs: update-image-tag
    runs-on: ubuntu-latest
    strategy:
      matrix:
        service: ${{ fromJson(needs.detect-changes.outputs.services) }}
    steps:
      - name: Wait for ArgoCD sync
        run: |
          # Poll ArgoCD API until the application is Healthy with the new revision
          MAX_WAIT=900    # 15 minute timeout
          ELAPSED=0
          while [ $ELAPSED -lt $MAX_WAIT ]; do
            STATUS=$(curl -s -H "Authorization: Bearer ${{ secrets.ARGOCD_TOKEN }}" \
              https://$ARGOCD_SERVER/api/v1/applications/${{ matrix.service }} \
              | jq -r '.status.health.status')
            REVISION=$(curl -s -H "Authorization: Bearer ${{ secrets.ARGOCD_TOKEN }}" \
              https://$ARGOCD_SERVER/api/v1/applications/${{ matrix.service }} \
              | jq -r '.status.sync.revision')
            if [ "$STATUS" = "Healthy" ] && [ "$REVISION" = "${{ github.sha }}" ]; then
              echo "Deployment successful: ${{ matrix.service }} is Healthy at ${{ github.sha }}"
              exit 0
            fi
            echo "Waiting... status=$STATUS revision=$REVISION elapsed=${ELAPSED}s"
            sleep 15
            ELAPSED=$((ELAPSED + 15))
          done
          echo "ERROR: Deployment did not become Healthy within 15 minutes"
          exit 1
```

---

## 7. Dockerfile Standard

All platform services must use the following multi-stage build pattern.

```dockerfile
# ── Stage 1: Builder ──────────────────────────────────────────────────────────
FROM golang:1.22-alpine AS builder

# Install ca-certificates for HTTPS calls and tzdata for time zones
RUN apk add --no-cache ca-certificates tzdata

WORKDIR /build

# Copy dependency manifests first (Docker layer cache optimization)
COPY go.mod go.sum ./
RUN go mod download && go mod verify

# Copy source code
COPY . .

# Build with static linking (required for distroless base)
# CGO_ENABLED=0 disables C bindings (required for distroless)
# -ldflags='-w -s' strips debug info (reduces binary size ~30%)
# -ldflags also injects version metadata at build time
ARG VCS_REF
ARG BUILD_DATE
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build \
    -ldflags="-w -s \
      -X main.version=${VCS_REF} \
      -X main.buildDate=${BUILD_DATE}" \
    -o /bin/service \
    ./cmd/server/

# ── Stage 2: Final image ──────────────────────────────────────────────────────
# distroless/static:nonroot contains: CA certificates, /etc/passwd (with nonroot user),
# timezone data. Nothing else — no shell, no package manager, no utilities.
# This eliminates entire classes of container escape vulnerabilities.
FROM gcr.io/distroless/static:nonroot

# Copy only required artifacts from builder
COPY --from=builder /bin/service /bin/service
COPY --from=builder /usr/share/zoneinfo /usr/share/zoneinfo
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/

# UID 65532 is the nonroot user defined in distroless/static:nonroot
# This matches the securityContext.runAsUser in the Kubernetes pod spec
USER 65532:65532

EXPOSE 8080 9090

# Use exec form (not shell form) to ensure SIGTERM is received by the process
# (not by a shell that ignores signals)
ENTRYPOINT ["/bin/service"]
```

**Image size compliance:** The multi-stage distroless build targets <50 MB. The CI pipeline measures the final image size and fails if it exceeds 60 MB (soft limit) or 100 MB (hard limit).

```yaml
# In GitHub Actions build job, after docker build:
- name: Check image size
  run: |
    SIZE_BYTES=$(docker image inspect \
      $REGISTRY/$PROJECT/platform/${{ matrix.service }}:${{ steps.tag.outputs.tag }} \
      --format='{{.Size}}')
    SIZE_MB=$((SIZE_BYTES / 1048576))
    echo "Image size: ${SIZE_MB}MB"
    if [ $SIZE_MB -gt 100 ]; then
      echo "ERROR: Image exceeds 100MB hard limit ($SIZE_MB MB)"
      exit 1
    elif [ $SIZE_MB -gt 50 ]; then
      echo "WARNING: Image exceeds 50MB target ($SIZE_MB MB) — create size reduction ticket"
    fi
```

---

## 8. Full Kubernetes Resource Templates

### 8.1 HorizontalPodAutoscaler

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: {{ include "service.fullname" . }}
  namespace: {{ .Release.Namespace }}
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: {{ include "service.fullname" . }}
  minReplicas: {{ .Values.autoscaling.minReplicas }}
  maxReplicas: {{ .Values.autoscaling.maxReplicas }}
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          # Scale up when average CPU across all pods exceeds 70%
          # Target 70% (not 100%) to leave headroom for traffic spikes
          averageUtilization: {{ .Values.autoscaling.targetCPUUtilizationPercentage }}
    - type: Resource
      resource:
        name: memory
        target:
          type: Utilization
          averageUtilization: 80
  behavior:
    scaleUp:
      # Allow scaling up fast during load spikes
      stabilizationWindowSeconds: 30    # Don't wait long before scaling up
      policies:
        - type: Pods
          value: 4                      # Add up to 4 pods per 60s
          periodSeconds: 60
        - type: Percent
          value: 100                    # Or double the pod count, whichever is larger
          periodSeconds: 60
      selectPolicy: Max
    scaleDown:
      # Scale down conservatively to avoid thrashing
      stabilizationWindowSeconds: 300   # Wait 5 min of sustained low load before scaling down
      policies:
        - type: Pods
          value: 2                      # Remove at most 2 pods per 5min
          periodSeconds: 300
```

### 8.2 PodDisruptionBudget

```yaml
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: {{ include "service.fullname" . }}
  namespace: {{ .Release.Namespace }}
spec:
  # Guarantee at least 2 pods are always available during voluntary disruptions
  # (node drain, rolling deploy). This is what allows zero-downtime node upgrades.
  minAvailable: {{ .Values.podDisruptionBudget.minAvailable }}
  selector:
    matchLabels:
      {{- include "service.selectorLabels" . | nindent 6 }}
```

### 8.3 Service

```yaml
apiVersion: v1
kind: Service
metadata:
  name: {{ include "service.fullname" . }}
  namespace: {{ .Release.Namespace }}
  labels:
    {{- include "service.labels" . | nindent 4 }}
spec:
  type: {{ .Values.service.type }}   # ClusterIP for all internal services
  selector:
    {{- include "service.selectorLabels" . | nindent 4 }}
  ports:
    - name: http
      port: {{ .Values.service.port }}
      targetPort: http
      protocol: TCP
    - name: metrics
      port: {{ .Values.service.metricsPort }}
      targetPort: metrics
      protocol: TCP
  # publishNotReadyAddresses: false (default) — ensures only Ready pods receive traffic
  # This, combined with the readinessProbe, guarantees new pods don't get traffic
  # until they are fully initialized
```

### 8.4 Resource Requests and Limits by Service Tier

| Service | CPU Request | CPU Limit | Memory Request | Memory Limit |
|---|---|---|---|---|
| `auth-service` | 250m | 1000m | 256Mi | 512Mi |
| `api-gateway` | 500m | 2000m | 512Mi | 1Gi |
| `game-engine` | 500m | 2000m | 512Mi | 2Gi |
| `sandbox` (per pod) | 100m | 500m | 256Mi | 512Mi |
| `multiplayer-server` | 250m | 1000m | 256Mi | 512Mi |
| `ai-worker` | 2000m | 4000m | 4Gi | 8Gi |
| `ingestion-worker` | 100m | 500m | 128Mi | 256Mi |
| `monitoring-prometheus` | 500m | 2000m | 2Gi | 8Gi |

---

*Module: Deployment · File: architecture.md · Last updated: 2026-05-20*
