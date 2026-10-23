import type Database from 'better-sqlite3';
import { fail } from './contracts.js';
export interface YearDepartment { id:string; organizationId:string; parentId:string|null; name:string; version:number }
export function currentAcademicYear() {
  const now=new Date();
  return now.getFullYear()-(now.getMonth()<8?1:0);
}
/** Stable department IDs keep historical foreign keys; each year owns its own tree. */
export class HeritageYearStructures {
  constructor(private db:Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS heritage_structure_years (
      organizationId TEXT NOT NULL REFERENCES heritage_organizations(id),
      academicYear INTEGER NOT NULL, nodes TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY(organizationId,academicYear))`);
  }
  read(org:string,year=currentAcademicYear()):{nodes:YearDepartment[];version:number;academicYear:number} {
    return this.db.transaction(()=>{
      let row=this.db.prepare('SELECT nodes,version FROM heritage_structure_years WHERE organizationId=? AND academicYear=?').get(org,year) as any;
      if(!row) {
        // Freeze the legacy tree once. Unopened years never copy another year's edits.
        let baseline=this.db.prepare('SELECT nodes FROM heritage_structure_years WHERE organizationId=? AND academicYear=0').get(org) as any;
        if(!baseline) {
          baseline={nodes:JSON.stringify(this.db.prepare('SELECT id,organizationId,parentId,name,version FROM heritage_departments WHERE organizationId=? ORDER BY name,id').all(org))};
          this.db.prepare('INSERT INTO heritage_structure_years(organizationId,academicYear,nodes) VALUES (?,0,?)').run(org,baseline.nodes);
        }
        this.db.prepare('INSERT INTO heritage_structure_years(organizationId,academicYear,nodes) VALUES (?,?,?)').run(org,year,baseline.nodes);
        row={nodes:baseline.nodes,version:1};
      }
      return {nodes:JSON.parse(row.nodes),version:row.version,academicYear:year};
    })();
  }
  write(org:string,year:number,nodes:YearDepartment[],expected:number) {
    if(!this.db.prepare('UPDATE heritage_structure_years SET nodes=?,version=version+1 WHERE organizationId=? AND academicYear=? AND version=?').run(JSON.stringify(nodes),org,year,expected).changes) fail(409,'组织架构已更新，请刷新');
  }
  years(org:string):number[] {
    return (this.db.prepare('SELECT academicYear FROM heritage_structure_years WHERE organizationId=? AND academicYear<>0 ORDER BY academicYear DESC').all(org) as any[]).map(r=>r.academicYear);
  }
}
