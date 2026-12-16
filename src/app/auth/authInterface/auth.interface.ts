export interface AdminIdentity {
  id: string;
  email: string;
}

export interface AdminWithVersion extends AdminIdentity {
  tokenVersion: number;
}

export interface TokenPayload {
  sub: string;
  tokenVersion: number;
}

export interface AuthResult {
  token: string;
  admin: AdminIdentity;
}
