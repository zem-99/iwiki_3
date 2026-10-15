/** Frontend future-scenario data. Never a source of real account authorization. */
export type Role = 'student' | 'teacher' | 'visitor';
export type Visibility = 'public' | 'teacher' | 'private';
export interface Department { id: string; name: string; description: string; color: string }
export interface Member { id: string; name: string; departmentId: string; title: string; college: string; campus: string; joined: string; bio: string; quote: string; avatarColor: string; projectIds: string[]; fictional: boolean; years: number[]; history: { year: number; title: string }[] }
export interface Project { id: string; name: string; tagline: string; domain: string; summary: string; stage: string; memberIds: string[]; documentIds: string[]; milestones: { date: string; title: string; detail: string }[]; accent: string }
export interface Activity { id: string; title: string; date: string; projectId?: string; memberIds: string[] }
export interface Experience { id: string; memberId: string; title: string; date: string; kind: string; role: string; location?: string; content: string; result: string; reflection: string; visibility: Visibility; documentIds: string[]; activityId?: string; projectId?: string }
export interface LibraryCategory { id: string; name: string; description: string; color: string }
export interface HeritageDocument { id: string; title: string; categoryId: string; format: string; summary: string; authorId: string; date: string; projectId?: string; experienceId?: string; tags: string[]; content: string[]; shared: boolean; accent: string; fileKey?: string; fileName?: string; mimeType?: string; size?: number }
export interface Evaluation { id: string; memberId: string; period: string; scores: number[]; comment: string; teacher: string; date: string }
export interface HeritageData { members: Member[]; departments: Department[]; projects: Project[]; activities: Activity[]; experiences: Experience[]; documents: HeritageDocument[]; categories: LibraryCategory[]; evaluations: Evaluation[] }
export interface HeritageState extends HeritageData { role: Role; currentMemberId: string; storageError: string }
export type NewExperience = Omit<Experience, 'id'>;
export type NewDocument = Omit<HeritageDocument, 'id'>;
export type NewEvaluation = Omit<Evaluation, 'id' | 'date'>;
export interface MemberStats { experiences: number; projects: number; documents: number; reflections: number; leads: number }
export interface BlueHubStore { state: HeritageState; member(id: string): Member | undefined; experiencesFor(id: string): Experience[]; documentsFor(id: string): HeritageDocument[]; canReadDocument(doc: HeritageDocument): boolean; statsFor(id: string): MemberStats; addExperience(input: NewExperience): Experience; addDocument(input: NewDocument): HeritageDocument; saveEvaluation(input: NewEvaluation): Evaluation; setRole(role: Role): void }
