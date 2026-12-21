export type UpdateStrategy =
  | 'incremental'
  | 'runtime-plugin'
  | 'blue-green-worker'
  | 'passenger-rolling'
  | 'config-reload'
  | 'none';

export type UpdateFileAction = 'add' | 'modify' | 'delete' | 'unchanged';

export type UpdateFileCategory = 'A_STATIC_NO_BUILD' | 'B_PARTIAL_BUILD' | 'C_RUNTIME_PLUGIN' | 'D_CORE_WORKER' | 'E_CONFIG_RELOAD' | 'F_PROTECTED';

export interface ManifestFileEntry {
  path: string;
  sha256: string;
  size: number;
  action: UpdateFileAction;
  category?: UpdateFileCategory;
  target?: 'frontend' | 'plugin' | 'core' | 'config' | 'migration';
  contentBase64?: string;
}

export interface UpdateManifest {
  version: string;
  release_id: string;
  created_at: string;
  description?: string;
  frontend: {
    version: string;
    strategy: 'incremental' | 'none';
    entryHash?: string;
  };
  backend: {
    version: string;
    strategy: 'runtime-plugin' | 'blue-green-worker' | 'passenger-rolling' | 'none';
    plugins?: string[];
  };
  dependencies?: Record<string, string>;
  compatibility?: {
    minNodeVersion?: string;
    appName?: string;
    minAppVersion?: string;
  };
  migrations?: string[];
  files: ManifestFileEntry[];
  rollback: boolean;
  signature?: string;
  signatureAlgorithm?: 'hmac-sha256';
  signedAt?: string;
}

export interface FrontendReleaseRecord {
  releaseId: string;
  version: string;
  createdAt: string;
  activatedAt: string;
  filesCount: number;
  changedFilesCount: number;
  totalBytes: number;
  manifestSha256: string;
  previousReleaseId: string | null;
  status: 'active' | 'previous' | 'archived' | 'rolled_back';
  dirPath: string;
  files: Array<{ path: string; sha256: string; size: number; action: UpdateFileAction }>;
}

export interface RuntimePluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  entry: string;
  sha256: string;
  dependencies?: Record<string, string>;
  compatibility?: {
    minNodeVersion?: string;
    apiVersion?: string;
  };
  routesPrefix?: string;
  author?: string;
  updatedAt?: string;
}

export interface RuntimePluginRuntimeInfo {
  id: string;
  name: string;
  version: string;
  previousVersion: string | null;
  description: string;
  status: 'active' | 'reloading' | 'error' | 'disabled' | 'rolled_back';
  sha256: string;
  verified: boolean;
  activeRequests: number;
  totalHandled: number;
  loadedAt: string;
  lastError: string | null;
  routesPrefix: string;
  canRollback: boolean;
  entryPath: string;
}

export interface WorkerSlotStatus {
  slot: 'A' | 'B';
  role: 'production' | 'staging' | 'standby' | 'draining' | 'stopped';
  pid: number | null;
  port: number | null;
  releaseId: string;
  version: string;
  status: 'healthy' | 'starting' | 'draining' | 'unhealthy' | 'stopped';
  activeConnections: number;
  startedAt: string | null;
  lastHealthCheckAt: string | null;
  checks: {
    httpHealth: boolean;
    dbConnectivity: boolean;
    apiCompatibility: boolean;
    authSystem: boolean;
  };
}

export interface DbMigrationDefinition {
  id: string;
  version: string;
  name: string;
  description: string;
  backwardCompatible: boolean;
  destructive: boolean;
  rollbackPlan: string;
}

export interface DbMigrationHistoryItem {
  id: string;
  version: string;
  name: string;
  status: 'applied' | 'rolled_back' | 'failed';
  appliedAt: string;
  rolledBackAt: string | null;
  backupArchive: string | null;
  checksum: string;
  detail: string;
}

export interface UpdateProgressState {
  active: boolean;
  jobId: string | null;
  mode: 'frontend' | 'plugin' | 'core' | 'full' | 'rollback' | 'migration' | null;
  operation?: 'github-check' | 'github-diff' | 'github-sync' | 'system' | null;
  stage: 'idle' | 'locking' | 'backup' | 'downloading' | 'verifying' | 'deploying' | 'health_check' | 'completed' | 'failed' | 'rolled_back';
  percent: number;
  downloadProgress: number;
  verificationProgress: number;
  deploymentProgress: number;
  healthCheckStatus: 'pending' | 'passed' | 'failed';
  message: string;
  stepDetail?: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

export interface UpdateLogItem {
  id: number;
  category: 'update' | 'deployment' | 'error' | 'security';
  level: 'info' | 'success' | 'warn' | 'error';
  action: string;
  actor: string;
  releaseId?: string | null;
  version?: string | null;
  detail: string;
  createdAt: string;
}

export interface UpdatePolicyConfig {
  autoCheckEnabled: boolean;
  autoApplyFrontend: boolean;
  autoApplyPlugins: boolean;
  checkIntervalMinutes: number;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  lastCheckedAt: string | null;
  latestAvailableVersion: string | null;
  latestAvailableReleaseId: string | null;
  manifestFeedUrl: string;
}

export interface UpdateLockState {
  locked: boolean;
  lockId: string | null;
  operation: string | null;
  lockedBy: string | null;
  lockedAt: string | null;
  expiresAt: string | null;
}

export interface PleskEnvironmentInfo {
  isPassenger: boolean;
  passengerEnv: string | null;
  passengerBaseUri: string | null;
  blueGreenSupervisor: boolean;
  runtimeMode: 'blue-green-supervisor' | 'plesk-passenger-rolling' | 'standalone-node';
  appRoot: string;
  documentRoot: string;
  nodeVersion: string;
  npmVersion: string;
  restartTriggerFile: string;
  restartTriggerWritable: boolean;
  port: number | string;
}

export type GitHubSourceMode = 'branch' | 'release';

export interface GitHubRepoConfig {
  enabled: boolean;
  repo: string;
  owner: string;
  name: string;
  branch: string;
  sourceMode: GitHubSourceMode;
  releaseTag: string;
  subPath: string;
  includeCore: boolean;
  autoDeployOnCheck: boolean;
  lastCheckedAt: string | null;
  lastRemoteCommitSha: string | null;
  lastRemoteCommitMessage: string | null;
  lastRemoteCommitDate: string | null;
  lastRemoteAuthor: string | null;
  lastRemoteReleaseTag: string | null;
  lastSyncedCommitSha: string | null;
  lastSyncedReleaseTag: string | null;
  lastSyncedAt: string | null;
  lastRepoVisibility: 'public' | 'private' | 'unknown';
  lastError: string | null;
  lastNotifiedCommitSha?: string | null;
  lastIgnoredCommitSha?: string | null;
  lastCheckSkipReason?: string | null;
}

export interface GitHubPublicStatus extends GitHubRepoConfig {
  hasToken: boolean;
  tokenSource: 'saved' | 'env' | 'none';
  tokenMasked: string | null;
  hasStoredEncryptedToken?: boolean;
  tokenDecryptMismatch?: boolean;
  hasPendingUpdate: boolean;
  storageSource?: 'mysql' | 'local' | 'default';
  mysqlSaved?: boolean;
  mysqlError?: string | null;
}

export interface GitHubAccessibleRepoItem {
  fullName: string;
  owner: string;
  name: string;
  private: boolean;
  visibility: 'public' | 'private';
  defaultBranch: string;
  description: string;
  updatedAt: string;
  htmlUrl: string;
}

export interface GitHubAccessibleReposResult {
  ok: boolean;
  account: {
    login: string;
    name: string;
    avatarUrl: string | null;
  } | null;
  accessScope: 'all_or_selected' | 'public_only' | 'empty';
  tokenSource: 'input' | 'saved' | 'env';
  totalCount: number;
  privateCount: number;
  publicCount: number;
  repos: GitHubAccessibleRepoItem[];
  message: string;
}

export interface GitHubDiffPreviewItem {
  path: string;
  category: UpdateFileCategory;
  size: number;
  sha256: string;
  localSize?: number | null;
  localSha256?: string | null;
  action: 'add' | 'modify';
}

export interface GitHubStagedPreview {
  stagingId: string;
  createdAt: string;
  repo: string;
  ref: string;
  commitSha: string;
  commitMessage: string;
  commitAuthor: string;
  commitDate: string;
  releaseTag: string | null;
  totalScannedFiles: number;
  unchangedCount: number;
  items: GitHubDiffPreviewItem[];
  blockedItems: Array<{ path: string; reason: string }>;
  counts: {
    total: number;
    frontend: number;
    plugin: number;
    core: number;
    config: number;
    blocked: number;
  };
}

