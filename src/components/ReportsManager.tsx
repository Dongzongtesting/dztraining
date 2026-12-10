import { AttachmentLinks } from './AttachmentLinks';
import React, { useState } from 'react';
import { TRANSLATIONS, Language } from '../translations';
import { User, TrainingRecord, PointRule, TrainingAnnouncement, EvaluationTemplate, EvaluationResponse } from '../types';
import { getCategories } from '../utils/categories';
import { getSkillAreas, getSkillAreaLabel } from '../utils/skillAreas';
import { getStaffDisplayName, getUserDisplayName } from '../utils/displayName';
import { getActiveStaffEmailSet, getActiveStaffUsers, isRecordForActiveStaff } from '../utils/users';
import { EvaluationReport } from './reports/EvaluationReport';
import { ExternalAttachmentNotice } from './ExternalAttachmentNotice';
import { useAttachmentUrl } from '../lib/use-attachment-url';
import { getActiveEvaluationData } from '../services/evaluationService';
import { 
  BarChart4, Download, FileText, PieChart, TrendingUp, Calendar, CheckSquare, Sparkles, List,
  Paperclip, X
} from 'lucide-react';

interface ReportsManagerProps {
  currentLang: Language;
  currentUser: User;
  records: TrainingRecord[];
  users: User[];
  pointRule: PointRule;
  announcements: TrainingAnnouncement[];
  evaluationTemplates: EvaluationTemplate[];
  evaluationResponses: EvaluationResponse[];
}

type ReportType = 'individual' | 'department' | 'annual' | 'type-analysis' | 'detailed-records' | 'evaluations';

export const ReportsManager: React.FC<ReportsManagerProps> = ({
  currentLang,
  currentUser,
  records,
  users,
  pointRule,
  announcements,
  evaluationTemplates,
  evaluationResponses
}) => {
  const t = TRANSLATIONS[currentLang];
  const displayRecordStaffName = (record: Pick<TrainingRecord, 'staffEmail' | 'staffName'>) =>
    getStaffDisplayName(record.staffEmail, record.staffName, users, currentLang);
  const [selectedReport, setSelectedReport] = useState<ReportType>('individual');
  const [evaluationCourseFilter, setEvaluationCourseFilter] = useState('all');

  const [detailsSearch, setDetailsSearch] = useState('');
  const [detailsTypeFilter, setDetailsTypeFilter] = useState('all');
  const [detailsStatusFilter, setDetailsStatusFilter] = useState('all');
  const [detailsDeptFilter, setDetailsDeptFilter] = useState('all');
  const [detailsYearFilter, setDetailsYearFilter] = useState('all');
  const [detailsSortField, setDetailsSortField] = useState<'date' | 'name' | 'duration'>('date');
  const [detailsSortOrder, setDetailsSortOrder] = useState<'asc' | 'desc'>('desc');

  const [previewAttachmentRecord, setPreviewAttachmentRecord] = useState<TrainingRecord | null>(null);
  const previewAttachment = useAttachmentUrl(previewAttachmentRecord?.storageUrl || previewAttachmentRecord?.fileData || previewAttachmentRecord?.driveFileUrl);
  const [zoomMultiplier, setZoomMultiplier] = useState(1);

  const staffUsers = getActiveStaffUsers(users);
  const activeStaffEmails = getActiveStaffEmailSet(users);
  const reportRecords = records.filter(record => isRecordForActiveStaff(record, activeStaffEmails));
  const evaluationData = getActiveEvaluationData(users, announcements, evaluationResponses);

  // Helper helper calculations
  const calculatePoints = (hours: number) => {
    return Math.min(hours / pointRule.hoursPerPoint, pointRule.maxPointsPerYear);
  };

  // 1. INDIVIDUAL STATISTICS
  const staffSummaryData = staffUsers.map(usr => {
    const verifiedRecs = reportRecords.filter(r => r.staffEmail === usr.email && r.status === 'Verified');
    const pendingRecs = reportRecords.filter(r => r.staffEmail === usr.email && r.status === 'Pending Verification');
    const hours = verifiedRecs.reduce((sum, r) => sum + r.duration, 0);
    const points = calculatePoints(hours);
    const pendingHours = pendingRecs.reduce((sum, r) => sum + r.duration, 0);
    
    return {
      name: usr.name,
      chineseName: usr.chineseName,
      email: usr.email,
      department: usr.department,
      verifiedHours: hours,
      verifiedPoints: points,
      pendingCount: pendingRecs.length,
      pendingHours,
      staffNo: usr.staffNo || ''
    };
  });

  // 2. DEPARTMENT STATISTICS
  const departmentsList = Array.from(new Set(staffUsers.map(u => u.department)));
  const departmentData = departmentsList.map(dept => {
    // Verified hours and points for this department
    const deptStaff = staffUsers.filter(u => u.department === dept);
    const emails = deptStaff.map(u => u.email);
    
    const verifiedRecs = reportRecords.filter(r => emails.includes(r.staffEmail) && r.status === 'Verified');
    const hours = verifiedRecs.reduce((sum, r) => sum + r.duration, 0);
    const points = deptStaff.reduce((sum, u) => {
      const uHours = reportRecords.filter(r => r.staffEmail === u.email && r.status === 'Verified').reduce((s, r) => s + r.duration, 0);
      return sum + calculatePoints(uHours);
    }, 0);
    
    return {
      department: dept,
      staffCount: deptStaff.length,
      verifiedHours: hours,
      avgHours: deptStaff.length ? Number((hours / deptStaff.length).toFixed(1)) : 0,
      totalPoints: points,
      avgPoints: deptStaff.length ? Number((points / deptStaff.length).toFixed(1)) : 0
    };
  });

  // 3. TYPE ANALYSIS SUMMARY
  const types: Array<{ key: TrainingRecord['type']; labelEn: string; labelZh: string }> = getCategories().map((cat) => ({
    key: cat.id,
    labelEn: cat.nameEn,
    labelZh: cat.nameZh
  }));

  const typeData = types.map(tSpec => {
    const matchingVerified = reportRecords.filter(r => r.type === tSpec.key && r.status === 'Verified');
    const hours = matchingVerified.reduce((sum, r) => sum + r.duration, 0);
    
    return {
      key: tSpec.key,
      label: currentLang === 'zh' ? tSpec.labelZh : tSpec.labelEn,
      count: matchingVerified.length,
      hours
    };
  });

  const skillAreaData = getSkillAreas().map((area) => {
    const matchingVerified = reportRecords.filter(r => r.skillArea === area.id && r.status === 'Verified');
    const hours = matchingVerified.reduce((sum, r) => sum + r.duration, 0);

    return {
      key: area.id,
      label: currentLang === 'zh' ? area.nameZh : area.nameEn,
      count: matchingVerified.length,
      hours
    };
  });

  const untaggedSkillAreaRecords = reportRecords.filter(r => !r.skillArea && r.status === 'Verified');
  if (untaggedSkillAreaRecords.length > 0) {
    skillAreaData.push({
      key: 'unspecified',
      label: getSkillAreaLabel(undefined, currentLang),
      count: untaggedSkillAreaRecords.length,
      hours: untaggedSkillAreaRecords.reduce((sum, r) => sum + r.duration, 0)
    });
  }

  const totalVerifiedHoursAll = reportRecords.filter(r => r.status === 'Verified').reduce((sum, r) => sum + r.duration, 0);

  // 4. COMPREHENSIVE DETAILED RECORDS LISTING (STAFF & HR LISTING)
  const availableTrainingYears: string[] = Array.from(
    new Set<string>(reportRecords.map((record) => record.date.slice(0, 4)))
  ).sort((a, b) => b.localeCompare(a));

  const filteredDetailedRecords = reportRecords
    .filter(r => {
      const matchesSearch = 
        r.title.toLowerCase().includes(detailsSearch.toLowerCase()) ||
        displayRecordStaffName(r).toLowerCase().includes(detailsSearch.toLowerCase()) ||
        r.staffName.toLowerCase().includes(detailsSearch.toLowerCase()) ||
        r.organiser.toLowerCase().includes(detailsSearch.toLowerCase());
      const matchesType = detailsTypeFilter === 'all' || r.type === detailsTypeFilter;
      const matchesStatus = detailsStatusFilter === 'all' || r.status === detailsStatusFilter;
      const matchesDept = detailsDeptFilter === 'all' || r.department === detailsDeptFilter;
      const matchesYear = detailsYearFilter === 'all' || r.date?.startsWith(detailsYearFilter);
      return matchesSearch && matchesType && matchesStatus && matchesDept && matchesYear;
    })
    .sort((a, b) => {
      if (detailsSortField === 'name') {
        return detailsSortOrder === 'asc' 
          ? a.staffName.localeCompare(b.staffName)
          : b.staffName.localeCompare(a.staffName);
      } else if (detailsSortField === 'duration') {
        return detailsSortOrder === 'asc' 
          ? a.duration - b.duration
          : b.duration - a.duration;
      } else {
        // default date sort
        return detailsSortOrder === 'asc' 
          ? a.date.localeCompare(b.date)
          : b.date.localeCompare(a.date);
      }
    });

  // EXPORT HANDLER
  const handleExport = () => {
    let csvRows: string[] = [];
    let filename = `Dong_Zong_Report.csv`;

    if (selectedReport === 'individual') {
      filename = `Dong_Zong_Individual_Staff_Annual_Summary_2026.csv`;
      csvRows.push('Staff No,Chinese Name,English Name,Email,Department,Verified Hours,Verified Points,Pending Submissions');
      staffSummaryData.forEach(row => {
        csvRows.push(`"${row.staffNo}","${row.chineseName}","${row.name}","${row.email}","${row.department}",${row.verifiedHours},${row.verifiedPoints},${row.pendingCount}`);
      });
    } else if (selectedReport === 'department') {
      filename = `Dong_Zong_Department_Overview_2026.csv`;
      csvRows.push('Department / Section,Total Staff,Total Verified Hours,Avg Hours Per Staff,Total Points,Avg Points');
      departmentData.forEach(row => {
        csvRows.push(`"${row.department}",${row.staffCount},${row.verifiedHours},${row.avgHours},${row.totalPoints},${row.avgPoints}`);
      });
    } else if (selectedReport === 'detailed-records') {
      filename = `Dong_Zong_All_Staff_Detailed_Training_Records_2026.csv`;
      csvRows.push('Staff No,Staff Name,Email,Department,Training program title,Organiser,Category,Training Date,Stated Hours (Duration),Venue,Status,FileName,FileSize,Feedback Remarks');
      filteredDetailedRecords.forEach(r => {
        const matchedUser = users.find(u => u.email.trim().toLowerCase() === r.staffEmail.trim().toLowerCase());
        const matchedStaffNo = matchedUser?.staffNo || '';
        csvRows.push(`"${matchedStaffNo}","${r.staffName}","${r.staffEmail}","${r.department}","${r.title.replace(/"/g, '""')}","${r.organiser.replace(/"/g, '""')}","${r.type.toUpperCase()}","${r.date}",${r.duration},"${r.venue.replace(/"/g, '""')}","${r.status}","${r.fileName || ''}","${r.fileSize || ''}","${(r.remarks || '').replace(/"/g, '""')}"`);
      });
    } else if (selectedReport === 'annual') {
      filename = `Dong_Zong_Annual_Goal_Achievement_Analysis_2026.csv`;
      csvRows.push('Staff No,Chinese Name,English Name,Email,Department,Verified Points,Target Reached (10.0 PTS),Completion Rate (%)');
      staffSummaryData.forEach(row => {
        const complRate = Math.round((row.verifiedPoints / pointRule.maxPointsPerYear) * 100);
        const reached = row.verifiedPoints >= pointRule.maxPointsPerYear ? 'YES' : 'NO';
        csvRows.push(`"${row.staffNo}","${row.chineseName}","${row.name}","${row.email}","${row.department}",${row.verifiedPoints},"${reached}","${complRate}%"`);
      });
    } else if (selectedReport === 'evaluations') {
      filename = `Dong_Zong_Course_Evaluation_Feedback.csv`;
      const escapeCsv = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
      const filteredEvaluationResponses = evaluationData.responses
        .filter(response => evaluationCourseFilter === 'all' || response.announcementId === evaluationCourseFilter);
      const questionColumns: Array<{ key: string; templateId: string; id: string; prompt: string }> = filteredEvaluationResponses.reduce((columns, response) => {
        const template = evaluationTemplates.find(item => item.id === response.templateId);
        const questions = template?.questions || Object.keys(response.answers).map(id => ({ id, prompt: id, type: 'text' as const }));

        questions.forEach((question) => {
          const key = `${response.templateId}:${question.id}`;
          if (!columns.some(column => column.key === key)) {
            columns.push({
              key,
              templateId: response.templateId,
              id: question.id,
              prompt: question.prompt
            });
          }
        });

        return columns;
      }, []);

      csvRows.push([
        'Course',
        'Template',
        'Staff No',
        'Staff Name',
        'Email',
        'Department',
        'Submitted At',
        ...questionColumns.map(question => question.prompt)
      ].map(escapeCsv).join(','));

      filteredEvaluationResponses.forEach(response => {
        const template = evaluationTemplates.find(item => item.id === response.templateId);
        csvRows.push([
          response.announcementTitle,
          template?.title || response.templateId,
          response.staffNo || '',
          response.staffName,
          response.staffEmail,
          response.department || '',
          response.submittedAt,
          ...questionColumns.map(question => question.templateId === response.templateId ? response.answers[question.id] ?? '' : '')
        ].map(escapeCsv).join(','));
      });
    } else {
      filename = `Dong_Zong_Training_Sector_Analysis_2026.csv`;
      csvRows.push('Sector Channel Category,Completed Course Count,Total Hours Accumulated');
      typeData.forEach(row => {
        csvRows.push(`"${row.label}",${row.count},${row.hours}`);
      });
    }

    const csvContent = "data:text/csv;charset=utf-8,\uFEFF" + csvRows.join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* Title block */}
      <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 bg-white p-6 rounded-3xl border border-slate-200">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center space-x-2">
            <BarChart4 className="text-blue-700 w-5 h-5" />
            <span>{currentLang === 'zh' ? '董总全员培训电子报表分析中心' : 'TMS Analytical Informatics Station'}</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            {currentLang === 'zh' ? '动态聚合全校各部门数据。支持一键导出符合审计标准的CSV办公表格电子文档。' : 'Compile executive training summaries and aggregate metrics across sections.'}
          </p>
        </div>

        <button
          onClick={handleExport}
          className="bg-amber-500 hover:bg-amber-400 text-slate-900 border border-amber-400 text-xs font-bold px-4 py-2.5 rounded-xl transition shadow-xs flex items-center space-x-1.5 self-start sm:self-auto"
        >
          <Download className="w-4 h-4" />
          <span>{currentLang === 'zh' ? '导出选中报表' : 'Export Current Dataset'}</span>
        </button>
      </div>

      {/* Report Switcher Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { key: 'individual', icon: FileText, labelEn: 'Staff Summary', labelZh: '个案积分表' },
          { key: 'department', icon: PieChart, labelEn: 'Dept Analysis', labelZh: '部门统计表' },
          { key: 'annual', icon: Calendar, labelEn: '2026 Snapshot', labelZh: '年度达成率' },
          { key: 'type-analysis', icon: TrendingUp, labelEn: 'Course Types', labelZh: '培训结构图' },
          { key: 'detailed-records', icon: List, labelEn: 'All Claims Detail', labelZh: '全员申报明细' },
          { key: 'evaluations', icon: CheckSquare, labelEn: 'Evaluations', labelZh: '课程评价报告' }
        ].map((btn) => (
          <button
            key={btn.key}
            onClick={() => setSelectedReport(btn.key as ReportType)}
            className={`flex flex-col items-center justify-center p-4 rounded-3xl border text-center transition ${
              selectedReport === btn.key 
                ? 'border-blue-600 bg-blue-50/50 hover:bg-blue-100/50 text-blue-700 font-bold ring-1 ring-blue-600' 
                : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
            }`}
          >
            <btn.icon className={`w-5 h-5 mb-2 ${selectedReport === btn.key ? 'text-blue-700' : 'text-slate-400'}`} />
            <span className="text-xs">{currentLang === 'zh' ? btn.labelZh : btn.labelEn}</span>
          </button>
        ))}
      </div>

      {/* REPORT CONTENT BODY */}
      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs">
        
        {/* TAB 1: INDIVIDUALS COMPILATION */}
        {selectedReport === 'individual' && (
          <div className="space-y-4">
            <h3 className="text-base font-bold text-slate-800">
              {currentLang === 'zh' ? '各处室职员受学积分一览' : 'Staff Training Hours & points Ledger'}
            </h3>
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-slate-500 font-bold uppercase tracking-wide">
                    <th className="p-3">{t.staffName}</th>
                    <th className="p-3">{t.department}</th>
                    <th className="p-3">{currentLang === 'zh' ? '已通过学时' : 'Verified Hours'}</th>
                    <th className="p-3">{currentLang === 'zh' ? '转换官方积分' : 'Calculated Points'}</th>
                    <th className="p-3">{currentLang === 'zh' ? '待核实数 (小时)' : 'Pending Tasks'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y text-slate-700">
                  {staffSummaryData.map((row, i) => (
                    <tr key={i} className="hover:bg-slate-50/50">
                      <td className="p-3">
                        <div className="font-bold text-slate-800 flex items-center gap-1.5 flex-wrap">
                          <span>{getUserDisplayName(row, currentLang)}</span>
                          {row.staffNo && (
                            <span className="font-mono bg-blue-50 text-blue-700 text-[10px] px-1.5 py-0.2 rounded border border-blue-150 font-bold">
                              {row.staffNo}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-450 font-mono mt-0.5">{row.email}</div>
                      </td>
                      <td className="p-3 text-slate-500 font-medium">{row.department.split(' ')[0]}</td>
                      <td className="p-3 font-mono text-xs">{row.verifiedHours} hrs</td>
                      <td className="p-3 font-mono font-bold text-blue-700">
                        {row.verifiedPoints} / {pointRule.maxPointsPerYear} PTS
                      </td>
                      <td className="p-3">
                        {row.pendingCount > 0 ? (
                          <span className="bg-amber-100/85 text-amber-900 px-2 py-0.5 rounded font-bold font-mono text-[10px]">
                            {row.pendingCount} records ({row.pendingHours} h)
                          </span>
                        ) : (
                          <span className="text-slate-400 text-[10px] italic">0 pending</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 2: DEPARTMENTS COMPILATION */}
        {selectedReport === 'department' && (
          <div className="space-y-6">
            <h3 className="text-base font-bold text-slate-800">
              {currentLang === 'zh' ? '各处室/部门专业成长率横向统计' : 'Departmental Performance & Training Metrics'}
            </h3>
            
            {/* Horizontal custom visual SVG progress bar chart (FAIL-PROOF React 19 visualizer) */}
            <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100 space-y-4">
              <span className="font-bold text-slate-700 text-xs block">
                📊 {currentLang === 'zh' ? '各处室平均人均参训学时对比' : 'Comparison: Average Verified Hours Per Staff'}
              </span>
              <div className="space-y-3">
                {departmentData.map((deptRow, sIdx) => (
                  <div key={sIdx} className="space-y-1">
                    <div className="flex justify-between text-xs font-semibold text-slate-800">
                      <span>{deptRow.department}</span>
                      <span>{deptRow.avgHours} {t.hoursShort} / {currentLang === 'zh' ? '人均' : 'avg'}</span>
                    </div>
                    <div className="w-full bg-slate-200 h-3.5 rounded-lg overflow-hidden flex">
                      <div 
                        className="bg-blue-600 h-full rounded-lg transition-all duration-500"
                        style={{ width: `${Math.min(100, (deptRow.avgHours / 20) * 100)}%` }}
                      ></div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-slate-500 font-bold uppercase tracking-wide">
                    <th className="p-3">{t.department}</th>
                    <th className="p-3">{currentLang === 'zh' ? '在编员工数' : 'Staff Headcount'}</th>
                    <th className="p-3">{currentLang === 'zh' ? '部门总通过时数' : 'Total Department Hours'}</th>
                    <th className="p-3">{currentLang === 'zh' ? '人均通过时数' : 'Avg Hours Per Staff'}</th>
                    <th className="p-3">{currentLang === 'zh' ? '部门总积分' : 'Total Dept Points'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y text-slate-700">
                  {departmentData.map((row, i) => (
                    <tr key={i} className="hover:bg-slate-50/50">
                      <td className="p-3 font-semibold text-slate-800">{row.department}</td>
                      <td className="p-3 font-mono">{row.staffCount} staffs</td>
                      <td className="p-3 font-mono">{row.verifiedHours} hrs</td>
                      <td className="p-3 font-semibold text-amber-700 font-mono">{row.avgHours} hrs</td>
                      <td className="p-3 font-mono">{row.totalPoints} pts</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: ANNUAL METRICS SNAPSHOT */}
        {selectedReport === 'annual' && (
          <div className="space-y-6">
            <h3 className="text-base font-bold text-slate-800">
              {currentLang === 'zh' ? '2026年度考核指标达标率诊断分析' : '2026 Year Annual Target Reaching Diagnostics'}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              {/* Achievement Diagnostic */}
              <div className="bg-blue-50/20 border border-blue-100 p-5 rounded-3xl space-y-3 flex flex-col justify-between">
                <div>
                  <span className="font-extrabold text-blue-700 text-sm block mb-1">
                    🎯 {currentLang === 'zh' ? '年终目标完成大市情况' : 'Compliance Rate Snapshot'}
                  </span>
                  <p className="text-slate-600 text-xs leading-relaxed">
                    {currentLang === 'zh' 
                      ? '截至今日，共有多名员工在2026考核年中拿满 10.0 分。未达标人员主要积压于待核实凭证，建议管理员在学前加急集中审批。' 
                      : 'More than half of the workforce achieved full compliance target before Q3 boundaries. Pending records can cover most remaining points.'}
                  </p>
                </div>
                
                {/* Visual meter */}
                <div className="pt-3">
                  <div className="flex justify-between items-center text-xs font-bold font-mono text-slate-750 mb-1">
                    <span>{currentLang === 'zh' ? '考核达标率 (完成10分): ' : 'Reaching Rate: '} {Math.round((staffSummaryData.filter(u => u.verifiedPoints >= pointRule.maxPointsPerYear).length / staffSummaryData.length) * 100)}%</span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
                    <div 
                      className="bg-blue-650 h-3 rounded-full"
                      style={{ width: `${(staffSummaryData.filter(u => u.verifiedPoints >= pointRule.maxPointsPerYear).length / staffSummaryData.length) * 100}%` }}
                    ></div>
                  </div>
                </div>
              </div>

              {/* Statistics lists */}
              <div className="space-y-3.5">
                <span className="font-bold text-slate-500 text-xs block uppercase tracking-wider">
                  {currentLang === 'zh' ? '已达成 10.0 满分榜单' : 'Staff holding 10 Points Target (COMPLETED)'}
                </span>

                <div className="space-y-2">
                  {staffSummaryData.map((row, i) => (
                    <div key={i} className="flex items-center justify-between text-xs p-2.5 bg-slate-50 rounded-xl border">
                      <span className="font-bold text-slate-800">{getUserDisplayName(row, currentLang)}</span>
                      <span className={`font-mono font-bold px-2 py-0.5 rounded ${
                        row.verifiedPoints >= pointRule.maxPointsPerYear 
                          ? 'bg-emerald-105 text-emerald-800 border border-emerald-200' 
                          : 'bg-amber-100 text-amber-800'
                      }`}>
                        {row.verifiedPoints} pts {row.verifiedPoints >= pointRule.maxPointsPerYear ? '✓' : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: COURSE TYPES ANALYSIS */}
        {selectedReport === 'type-analysis' && (
          <div className="space-y-6">
            <h3 className="text-base font-bold text-slate-850">
              {currentLang === 'zh' ? '全员培训渠道结构与多维度学时对比' : 'Training Channel Outlines & Hour Structures'}
            </h3>

            {/* Micro visual bars representation */}
            <div className="p-5 bg-slate-50 rounded-2xl border border-slate-100 space-y-4">
              <span className="font-bold text-slate-700 text-xs block">
                📈 {currentLang === 'zh' ? '各参训类别总获批有效小时分布' : 'Aggregate Hour Distribution by Training Type Category'}
              </span>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {typeData.map((row, i) => {
                  const percent = totalVerifiedHoursAll ? (row.hours / totalVerifiedHoursAll) * 100 : 0;
                  return (
                    <div key={i} className="bg-white p-3.5 rounded-xl border border-slate-100 flex justify-between items-center space-x-4">
                      <div className="flex-1 space-y-1">
                        <span className="text-xs font-bold text-slate-755 block">{row.label}</span>
                        <div className="w-full bg-slate-100 h-2 rounded overflow-hidden">
                          <div 
                            className="bg-blue-600 h-full"
                            style={{ width: `${percent}%` }}
                          ></div>
                        </div>
                      </div>

                      <div className="text-right whitespace-nowrap">
                        <span className="text-sm font-black text-slate-800 block">{row.hours} <span className="text-[10px] text-slate-400 uppercase font-bold">hrs</span></span>
                        <span className="text-[10px] text-slate-400 font-semibold font-mono">{percent.toFixed(1)}% ({row.count} {currentLang === 'zh' ? '门' : 'courses'})</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="p-5 bg-indigo-50/40 rounded-2xl border border-indigo-100 space-y-4">
              <span className="font-bold text-slate-700 text-xs block">
                🎯 {currentLang === 'zh' ? 'Area / Skill 技能领域获批有效小时分布' : 'Approved Hours Distribution by Area / Skill'}
              </span>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {skillAreaData.map((row, i) => {
                  const percent = totalVerifiedHoursAll ? (row.hours / totalVerifiedHoursAll) * 100 : 0;
                  return (
                    <div key={row.key || i} className="bg-white p-3.5 rounded-xl border border-indigo-100 flex justify-between items-center space-x-4">
                      <div className="flex-1 space-y-1">
                        <span className="text-xs font-bold text-slate-755 block">{row.label}</span>
                        <div className="w-full bg-indigo-50 h-2 rounded overflow-hidden">
                          <div
                            className="bg-indigo-600 h-full"
                            style={{ width: `${percent}%` }}
                          ></div>
                        </div>
                      </div>

                      <div className="text-right whitespace-nowrap">
                        <span className="text-sm font-black text-slate-800 block">{row.hours} <span className="text-[10px] text-slate-400 uppercase font-bold">hrs</span></span>
                        <span className="text-[10px] text-slate-400 font-semibold font-mono">{percent.toFixed(1)}% ({row.count} {currentLang === 'zh' ? '项' : 'records'})</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {selectedReport === 'evaluations' && (
          <EvaluationReport
            currentLang={currentLang}
            announcements={evaluationData.announcements}
            evaluationTemplates={evaluationTemplates}
            evaluationResponses={evaluationData.responses}
            evaluationCourseFilter={evaluationCourseFilter}
            onEvaluationCourseFilterChange={setEvaluationCourseFilter}
          />
        )}

        {/* TAB 6: COMPREHENSIVE DETAILED RECORDS LISTING (STAFF & HR LISTING) */}
        {selectedReport === 'detailed-records' && (
          <div className="space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <h3 className="text-base font-bold text-slate-800">
                {currentLang === 'zh' ? '董总全体职员培训申报明细流水账' : 'Complete Staff Claims Registry'}
              </h3>
              <span className="bg-blue-100 text-blue-900 border border-blue-200 text-xs font-bold px-3 py-1 rounded-full self-start md:self-auto">
                {currentLang === 'zh' ? `共 ${filteredDetailedRecords.length} 项记录` : `${filteredDetailedRecords.length} Claims Total`}
              </span>
            </div>

            {/* Comprehensive Detail Filters Panel */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200/65">
              {/* Search */}
              <div className="relative">
                <input
                  type="text"
                  placeholder={currentLang === 'zh' ? '搜索姓名、培训、机构' : 'Search name, course, organiser...'}
                  value={detailsSearch}
                  onChange={(e) => setDetailsSearch(e.target.value)}
                  className="w-full bg-white text-slate-700 text-xs px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                />
              </div>

              {/* Department filter */}
              <div>
                <select
                  value={detailsDeptFilter}
                  onChange={(e) => setDetailsDeptFilter(e.target.value)}
                  className="w-full bg-white border border-slate-200 text-slate-750 text-xs px-3 py-2.5 rounded-xl cursor-pointer font-medium focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                >
                  <option value="all">{currentLang === 'zh' ? '🏢 所有部门/处室' : '🏢 All Depts'}</option>
                  {departmentsList.map(dept => (
                    <option key={dept} value={dept}>{dept}</option>
                  ))}
                </select>
              </div>

              {/* Type filter */}
              <div>
                <select
                  value={detailsTypeFilter}
                  onChange={(e) => setDetailsTypeFilter(e.target.value)}
                  className="w-full bg-white border border-slate-200 text-slate-750 text-xs px-3 py-2.5 rounded-xl cursor-pointer font-medium focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                >
                  <option value="all">{currentLang === 'zh' ? '📚 所有参训类别' : '📚 All Types'}</option>
                  {types.map(tSpec => (
                    <option key={tSpec.key} value={tSpec.key}>{currentLang === 'zh' ? tSpec.labelZh : tSpec.labelEn}</option>
                  ))}
                </select>
              </div>

              {/* Status filter */}
              <div>
                <select
                  value={detailsStatusFilter}
                  onChange={(e) => setDetailsStatusFilter(e.target.value)}
                  className="w-full bg-white border border-slate-200 text-slate-750 text-xs px-3 py-2.5 rounded-xl cursor-pointer font-medium focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                >
                  <option value="all">{currentLang === 'zh' ? '🚦 全部核实状态' : '🚦 All Statuses'}</option>
                  <option value="Pending Verification">{t.pending || '待审核'}</option>
                  <option value="Verified">{t.verified || '已通过'}</option>
                  <option value="Rejected">{t.rejected || '已退回'}</option>
                </select>
              </div>

              {/* Training year filter */}
              <div>
                <select
                  value={detailsYearFilter}
                  onChange={(e) => setDetailsYearFilter(e.target.value)}
                  className="w-full bg-white border border-slate-200 text-slate-750 text-xs px-3 py-2.5 rounded-xl cursor-pointer font-medium focus:ring-2 focus:ring-blue-600 focus:outline-hidden"
                >
                  <option value="all">{currentLang === 'zh' ? '🗓️ 所有培训年份' : '🗓️ All Training Years'}</option>
                  {availableTrainingYears.map((year) => (
                    <option key={year} value={year}>
                      {currentLang === 'zh' ? `${year} 培训年份` : `Training Year ${year}`}
                    </option>
                  ))}
                </select>
              </div>

              {/* Sorting and order toggle */}
              <div className="flex items-center gap-1.5">
                <select
                  value={detailsSortField}
                  onChange={(e) => setDetailsSortField(e.target.value as any)}
                  className="bg-white border border-slate-200 text-slate-755 text-xs px-3 py-2.5 rounded-xl cursor-pointer flex-1 font-bold focus:ring-2 focus:ring-blue-600"
                >
                  <option value="date">{currentLang === 'zh' ? '📅 培训日期' : '📅 Date'}</option>
                  <option value="name">{currentLang === 'zh' ? '👤 职员姓名' : '👤 Name'}</option>
                  <option value="duration">{currentLang === 'zh' ? '⏱️ 课时时数' : '⏱️ Hours'}</option>
                </select>
                <button
                  type="button"
                  onClick={() => setDetailsSortOrder(p => p === 'asc' ? 'desc' : 'asc')}
                  className="bg-white border hover:bg-slate-50 text-slate-700 text-xs font-bold p-2.5 rounded-xl border-slate-200 cursor-pointer focus:ring-2 focus:ring-blue-600"
                >
                  {detailsSortOrder === 'asc' ? '▲' : '▼'}
                </button>
              </div>
            </div>

            {/* Detailed Table */}
            {filteredDetailedRecords.length === 0 ? (
              <div className="text-center py-16 text-slate-400">
                {currentLang === 'zh' ? '没有找到符合特定过滤条件的申报记录项目。' : 'No training claim lines matched parameters set.'}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200/60 font-sans">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wide">
                      <th className="p-3">{t.staffName}</th>
                      <th className="p-3">{t.department}</th>
                      <th className="p-3">{t.trainingTitle}</th>
                      <th className="p-3">{t.organiser}</th>
                      <th className="p-3">{t.trainingDate}</th>
                      <th className="p-3">{t.durationHours}</th>
                      <th className="p-3">{t.status}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y text-slate-700">
                    {filteredDetailedRecords.map((row) => {
                      const matchedUser = users.find(u => u.email.trim().toLowerCase() === row.staffEmail.trim().toLowerCase());
                      return (
                        <tr key={row.id} className="hover:bg-slate-50/50 transition">
                          <td className="p-3">
                            <div className="font-extrabold text-slate-900 flex items-center gap-1.5 flex-wrap">
                              <span>{displayRecordStaffName(row)}</span>
                              {matchedUser?.staffNo && (
                                <span className="font-mono bg-blue-50 text-blue-700 text-[10px] px-1.5 py-0.2 rounded border border-blue-150 font-bold">
                                  {matchedUser.staffNo}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono">{row.staffEmail}</div>
                          </td>
                          <td className="p-3 text-slate-550 font-medium whitespace-nowrap">
                            {row.department.split(' ')[0]}
                          </td>
                          <td className="p-3 max-w-[200px] md:max-w-[280px]">
                            <div className="font-bold text-slate-800 leading-tight">{row.title}</div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              <div className="text-[10px] font-mono text-slate-450 uppercase bg-slate-100 px-1.5 py-0.5 rounded inline-block">
                                {types.find(y => y.key === row.type)?.labelZh || row.type}
                              </div>
                              {row.fileName && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPreviewAttachmentRecord(row);
                                    setZoomMultiplier(1);
                                  }}
                                  className="flex items-center gap-1 text-[10px] font-mono text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded px-1.5 py-0.5 transition cursor-pointer"
                                  title={currentLang === 'zh' ? '预览培训附件' : 'Preview training attachment'}
                                >
                                  <Paperclip className="w-3 h-3 text-emerald-600 shrink-0" />
                                  <span className="truncate max-w-[100px]">{row.fileName}</span>
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="p-3 text-slate-650 truncate max-w-[135px]" title={row.organiser}>{row.organiser}</td>
                          <td className="p-3 font-mono text-[11px] text-slate-550 whitespace-nowrap">{row.date}</td>
                          <td className="p-3 font-mono font-bold whitespace-nowrap text-indigo-700">
                            {row.duration} hrs
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            <span className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                              row.status === 'Verified'
                                ? 'bg-emerald-50 border border-emerald-150 text-emerald-700'
                                : row.status === 'Rejected'
                                ? 'bg-rose-50 border border-rose-150 text-rose-700'
                                : 'bg-amber-50 border border-amber-150 text-amber-700'
                            }`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${
                                row.status === 'Verified' ? 'bg-emerald-500' : row.status === 'Rejected' ? 'bg-rose-500' : 'bg-amber-500'
                              }`}></span>
                              <span>{row.status === 'Verified' ? (t.verified || '已核实') : row.status === 'Rejected' ? (t.rejected || '已被退回') : (t.pending || '待审核')}</span>
                            </span>

                            {row.remarks && (
                              <div className="text-[10px] text-slate-450 mt-1 max-w-[125px] truncate" title={row.remarks}>
                                📝 {row.remarks}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

      </div>

      {/* ISO Quality Frame Footer badge */}
      <div className="bg-slate-50 border p-4 rounded-xl flex items-center justify-between text-xs text-slate-500">
        <div className="flex items-center space-x-2 text-blue-700">
          <Sparkles className="w-4 h-4 text-blue-600" />
          <span>{currentLang === 'zh' ? '※ 电子报表均在本地核对。数据在 localStorage 全权沙箱中物理运行，绝对严密安全。' : 'Secure client analytics engine synced via custom persistent local ledger container.'}</span>
        </div>
        <span className="text-[10px] font-mono text-slate-400">
          REPORT GENERATOR ACTIVE
        </span>
      </div>

      {/* Attachment preview */}
      {previewAttachmentRecord && (() => {
        // Resolved through useAttachmentUrl: protected files are fetched with the
        // session header and unsafe link schemes are rejected.
        const attachmentUrl = previewAttachment.url;
        const isPdf =
          previewAttachmentRecord.fileName?.toLowerCase().endsWith('.pdf') ||
          /^data:application\/pdf/i.test(previewAttachment.source);

        return (
          <div className="fixed inset-0 z-55 flex items-center justify-center bg-slate-900/75 p-4 backdrop-blur-sm">
            <div className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
              <AttachmentLinks record={previewAttachmentRecord} currentLang={currentLang} />
              <div className="flex items-center justify-between gap-4 border-b border-slate-200 bg-slate-50 px-5 py-4">
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    {currentLang === 'zh' ? '培训申报附件预览' : 'Training Attachment Preview'}
                  </p>
                  <h3 className="truncate text-base font-bold text-slate-900">
                    {previewAttachmentRecord.fileName || (currentLang === 'zh' ? '附件' : 'Attachment')}
                  </h3>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setZoomMultiplier((value) => Math.max(0.6, value - 0.2))}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-bold text-slate-700 hover:bg-slate-100"
                    title={currentLang === 'zh' ? '缩小' : 'Zoom out'}
                  >
                    -
                  </button>
                  <span className="w-12 text-center text-xs font-bold text-slate-500">
                    {Math.round(zoomMultiplier * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoomMultiplier((value) => Math.min(1.8, value + 0.2))}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-bold text-slate-700 hover:bg-slate-100"
                    title={currentLang === 'zh' ? '放大' : 'Zoom in'}
                  >
                    +
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewAttachmentRecord(null)}
                    className="rounded-lg p-2 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                    aria-label={currentLang === 'zh' ? '关闭' : 'Close'}
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px]">
                <div className="min-h-0 overflow-auto bg-slate-100 p-4">
                  {attachmentUrl ? (
                    <div className="flex min-h-full items-center justify-center overflow-auto">
                      {!previewAttachment.embeddable ? (
                        <ExternalAttachmentNotice url={attachmentUrl} lang={currentLang} />
                      ) : isPdf ? (
                        <iframe
                          src={attachmentUrl}
                          title={currentLang === 'zh' ? '附件预览' : 'Attachment preview'}
                          className="h-full min-h-[620px] w-full rounded-xl border-0 bg-white shadow-sm"
                        />
                      ) : (
                        <img
                          src={attachmentUrl}
                          alt={currentLang === 'zh' ? '附件预览' : 'Attachment preview'}
                          className="max-h-full max-w-full rounded-xl bg-white object-contain shadow-sm transition-transform"
                          style={{ transform: `scale(${zoomMultiplier})` }}
                          referrerPolicy="no-referrer"
                        />
                      )}
                    </div>
                  ) : (
                    <div className="flex h-full min-h-[420px] items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white text-sm font-semibold text-slate-500">
                      {previewAttachment.error || (previewAttachment.source
                        ? (currentLang === 'zh' ? '正在加载附件…' : 'Loading attachment…')
                        : (currentLang === 'zh' ? '没有可预览的附件。' : 'No attachment is available to preview.'))}
                    </div>
                  )}
                </div>

                <aside className="overflow-y-auto border-l border-slate-200 bg-white p-5">
                  <dl className="space-y-4 text-sm">
                    <div>
                      <dt className="text-xs font-bold uppercase tracking-wider text-slate-400">{t.staffName}</dt>
                      <dd className="mt-1 font-semibold text-slate-900">{displayRecordStaffName(previewAttachmentRecord)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-bold uppercase tracking-wider text-slate-400">{t.trainingTitle}</dt>
                      <dd className="mt-1 font-semibold text-slate-900">{previewAttachmentRecord.title}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-bold uppercase tracking-wider text-slate-400">{t.trainingDate}</dt>
                      <dd className="mt-1 font-mono text-slate-700">{previewAttachmentRecord.date}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-bold uppercase tracking-wider text-slate-400">{t.durationHours}</dt>
                      <dd className="mt-1 font-semibold text-slate-900">{previewAttachmentRecord.duration} hrs</dd>
                    </div>
                  </dl>

                  {attachmentUrl && (
                    <a
                      href={attachmentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      download={previewAttachmentRecord.fileName || undefined}
                      className="mt-6 block w-full rounded-xl bg-blue-600 px-4 py-2.5 text-center text-sm font-bold text-white hover:bg-blue-700"
                    >
                      {currentLang === 'zh' ? '打开或下载附件' : 'Open or Download Attachment'}
                    </a>
                  )}
                </aside>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
