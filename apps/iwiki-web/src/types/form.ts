export type FormStatus = 'draft' | 'collecting' | 'paused' | 'ended';
export type FormMode = 'collect' | 'manage' | 'approval';
export type QuestionType = 'single' | 'multiple' | 'text' | 'textarea' | 'number' | 'date' | 'rating' | 'file';
export type AttachmentAnswer = { id: string; uploadToken: string; name: string; type: string; size: number };
export type AnswerValue = string | number | string[] | AttachmentAnswer[] | null;
export type FormAnswers = Record<string, AnswerValue>;

export type FormQuestion = {
  id: string;
  type: QuestionType;
  title: string;
  description: string;
  required: boolean;
  options: string[];
  minSelections?: number;
  maxSelections?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  maxFiles?: number;
  maxSizeMb?: number;
  allowedExtensions?: string[];
};

export type FormSettings = {
  successMessage: string;
  deadline: string | null;
  identityMode: 'anonymous' | 'identified';
  realNameQuestionId: string;
  studentIdQuestionId: string;
};

export type ApprovalNode = { id?: string; name: string; approverId: string; approverName?: string; position?: number };
export type FormTemplate = { id: string; name: string; description: string };
export type FormSummary = {
  id: string;
  title: string;
  description: string;
  status: FormStatus;
  mode: FormMode;
  responseCount: number;
  createdAt: string;
  updatedAt: string;
  publishedVersion: number;
  shareToken: string;
  accessRole: 'owner' | 'collaborator';
  businessType: string;
  businessId: string;
};
export type FormPermissions = { export: boolean; attachments: boolean; manageFields: boolean; questionIds: string[] | null; managementFieldIds: string[] | null };
export type FormDetail = FormSummary & {
  questions: FormQuestion[];
  settings: FormSettings;
  approvalNodes: ApprovalNode[];
  collaborators: { userId: string; name: string; createdAt: string; permissions: FormPermissions }[];
  canEdit: boolean;
  permissions: FormPermissions;
  managementFields: ManagementField[];
};
export type ManagementField = { id: string; name: string; type: 'text' | 'number' | 'single' | 'date'; options: string[]; defaultValue: string; position: number; createdAt: string };
export type FormResponse = {
  id: string;
  formId: string;
  versionId: string;
  answers: FormAnswers;
  management: Record<string, string>;
  matchStatus: 'none' | 'matched' | 'unmatched' | 'duplicate';
  approvalStatus: 'none' | 'pending' | 'approved' | 'rejected' | 'returned';
  currentNode: number | null;
  createdAt: string;
  updatedAt: string;
};
export type ApprovalLog = { id: string; nodeId: string | null; nodeName: string; actorName: string; action: 'submit' | 'approve' | 'reject' | 'return' | 'resubmit'; comment: string; createdAt: string };
export type ResponseDetail = FormResponse & {
  questions: FormQuestion[];
  attachments: { id: string; questionId: string; name: string; type: string; size: number }[];
  managementAudit: { id: string; fieldId: string; fieldName: string; actorName: string; oldValue: string; newValue: string; createdAt: string }[];
  approvalLogs: ApprovalLog[];
};
export type PublicForm = { id: string; title: string; description: string; status: FormStatus; mode: FormMode; questions: FormQuestion[]; settings: FormSettings };
export type Receipt = Omit<ResponseDetail, 'management' | 'managementAudit'> & { formTitle: string; shareToken: string; mode: FormMode; canEdit: boolean };
export type TargetData = {
  items: { id: string; name: string; studentId: string; status: 'filled' | 'unfilled'; responseId: string | null; submittedAt: string | null }[];
  summary: { total: number; filled: number; unfilled: number; completionRate: number; pendingReview: number };
};
export type ApprovalTask = { id: string; formId: string; formTitle: string; approvalStatus: FormResponse['approvalStatus']; currentNode: number | null; createdAt: string; updatedAt: string; handledAt: string | null; handledAction: ApprovalLog['action'] | null };
export type ApprovalDetail = ResponseDetail & { formTitle: string; canProcess: boolean; currentNodeName: string };
