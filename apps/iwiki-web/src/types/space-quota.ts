/** 空间配额上限；null 表示不限 */
export interface SpaceQuotaLimits {
  maxPages: number | null;
  maxBytes: number | null;
}

export interface SpaceQuotaUsage {
  pages: number;
  bytes: number;
}

/** 空间配额 + 本级（含子空间）用量 + 祖先空间上仍生效的配额 */
export interface SpaceQuotaInfo {
  spaceId: string;
  limits: SpaceQuotaLimits;
  usage: SpaceQuotaUsage;
  inherited: {
    spaceId: string;
    spaceName: string;
    limits: SpaceQuotaLimits;
    usage: SpaceQuotaUsage;
  }[];
}
