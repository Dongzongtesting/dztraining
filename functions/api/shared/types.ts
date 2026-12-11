export interface Env {
  DB: {
    prepare(query: string): {
      bind(...values: unknown[]): any;
      all<T>(): Promise<{ results: T[] }>;
      first<T>(): Promise<T | null>;
      run(): Promise<unknown>;
    };
    batch(statements: any[]): Promise<unknown>;
  };
  FILES: {
    put(
      key: string,
      value: ArrayBuffer,
      options?: { metadata?: Record<string, string> },
    ): Promise<void>;
    getWithMetadata<T>(
      key: string,
      type: 'arrayBuffer',
    ): Promise<{ value: ArrayBuffer | null; metadata: T | null }>;
    delete(key: string): Promise<void>;
  };
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  SESSION_SECRET?: string;
  REQUIRE_SESSION_SECRET?: string;
  READ_ONLY_MODE?: string;
}

export type PagesFunction<TEnv> = (context: {
  request: Request;
  env: TEnv;
  params: Record<string, string | string[]>;
}) => Response | Promise<Response>;

export type CollectionName =
  | 'users'
  | 'records'
  | 'announcements'
  | 'policies'
  | 'departments'
  | 'logs'
  | 'notifications'
  | 'evaluationTemplates'
  | 'evaluationResponses';

export type ItemResource =
  | 'users'
  | 'announcements'
  | 'evaluation-templates'
  | 'evaluation-responses';

export type UserRole = 'hr_admin' | 'hr_agent' | 'staff';

export type SessionPayload = {
  email: string;
  role: UserRole;
  exp: number;
  /** Signed in with the legacy default password: the session may only change it. */
  mustChangePassword?: boolean;
};
