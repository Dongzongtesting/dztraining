import React from 'react';
import type { EvaluationResponse, EvaluationTemplate, TrainingAnnouncement } from '../../types';
import type { Language } from '../../translations';
import { getEvaluationDistributionStats } from '../../services/evaluationService';

interface EvaluationReportProps {
  currentLang: Language;
  announcements: TrainingAnnouncement[];
  evaluationTemplates: EvaluationTemplate[];
  evaluationResponses: EvaluationResponse[];
  evaluationCourseFilter: string;
  onEvaluationCourseFilterChange: (value: string) => void;
}

const ratingScores = [5, 4, 3, 2, 1];
const ratingColors = ['#4f46e5', '#2563eb', '#10b981', '#f59e0b', '#ef4444'];

const buildPieGradient = (answers: number[]) => {
  if (!answers.length) return '#e2e8f0';
  let cursor = 0;
  return `conic-gradient(${ratingScores.map((score, scoreIndex) => {
    const count = answers.filter(answer => answer === score).length;
    const start = cursor;
    cursor += (count / answers.length) * 100;
    return `${ratingColors[scoreIndex]} ${start}% ${cursor}%`;
  }).join(', ')})`;
};

export const EvaluationReport: React.FC<EvaluationReportProps> = ({
  currentLang,
  announcements,
  evaluationTemplates,
  evaluationResponses,
  evaluationCourseFilter,
  onEvaluationCourseFilterChange,
}) => (
  <div className="space-y-5">
    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
      <div>
        <h3 className="text-base font-bold text-slate-850">
          {currentLang === 'zh' ? '课程评价数据报告' : 'Course Evaluation Data Report'}
        </h3>
        <p className="text-xs text-slate-400 mt-1">
          {currentLang === 'zh' ? '以图表汇总课程评价结果；个别职员反馈仅通过 CSV 导出。' : 'Aggregate course evaluation results with charts; individual feedback is available only in CSV export.'}
        </p>
      </div>
      <select
        value={evaluationCourseFilter}
        onChange={(e) => onEvaluationCourseFilterChange(e.target.value)}
        className="bg-slate-50 border border-slate-200 text-slate-700 text-xs px-3 py-2.5 rounded-xl font-bold"
      >
        <option value="all">{currentLang === 'zh' ? '全部课程评价' : 'All Course Evaluations'}</option>
        {announcements.filter(ann => ann.evaluationTemplateId).map((ann) => (
          <option key={ann.id} value={ann.id}>{ann.title}</option>
        ))}
      </select>
    </div>

    {announcements.filter(ann => ann.evaluationTemplateId && (evaluationCourseFilter === 'all' || ann.id === evaluationCourseFilter)).map((ann) => {
      const template = evaluationTemplates.find(item => item.id === ann.evaluationTemplateId);
      const responses = evaluationResponses.filter(response => response.announcementId === ann.id);
      const questions = template?.questions || Object.keys(responses[0]?.answers || {}).map(id => ({ id, prompt: id, type: 'text' as const }));
      const ratingQuestions = template?.questions.filter(question => question.type === 'rating') || [];
      const averageRating = ratingQuestions.length && responses.length
        ? (
            responses.reduce((sum, response) => {
              const total = ratingQuestions.reduce((qSum, question) => qSum + Number(response.answers[question.id] || 0), 0);
              return sum + (total / ratingQuestions.length);
            }, 0) / responses.length
          ).toFixed(2)
        : 'N/A';
      const { distributedCount: evaluationDistributedCount, responseRate } = getEvaluationDistributionStats(ann, responses);
      const overallRatingAnswers = ratingQuestions
        .flatMap(question => responses.map(response => Number(response.answers[question.id])))
        .filter(answer => !Number.isNaN(answer));

      return (
        <div key={ann.id} className="border border-slate-200 rounded-2xl p-4 bg-slate-50/40 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="font-extrabold text-slate-800">{ann.title}</div>
              <div className="text-xs text-slate-400">{template?.title || ann.evaluationTemplateId}</div>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="bg-blue-50 border border-blue-100 text-blue-700 rounded-full px-3 py-1 font-bold">
                {responses.length} {currentLang === 'zh' ? '份反馈' : 'responses'}
              </span>
              <span className="bg-emerald-50 border border-emerald-100 text-emerald-700 rounded-full px-3 py-1 font-bold">
                {currentLang === 'zh' ? '回收率' : 'Response Rate'}: {responseRate}% ({responses.length}/{evaluationDistributedCount})
              </span>
              <span className="bg-indigo-50 border border-indigo-100 text-indigo-700 rounded-full px-3 py-1 font-bold">
                {currentLang === 'zh' ? '平均评分' : 'Avg Rating'}: {averageRating}
              </span>
            </div>
          </div>

          {responses.length === 0 ? (
            <div className="text-xs text-slate-400 italic bg-white border border-slate-100 rounded-xl p-3">
              {currentLang === 'zh' ? '暂无职员提交评价。' : 'No evaluation responses submitted yet.'}
            </div>
          ) : (
            <div className="space-y-4">
              {ratingQuestions.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center gap-4">
                  <div
                    className="w-28 h-28 rounded-full border-8 border-white shadow-inner shrink-0"
                    style={{ background: buildPieGradient(overallRatingAnswers) }}
                    title={currentLang === 'zh' ? '整体评分分布' : 'Overall rating distribution'}
                  ></div>
                  <div className="flex-1">
                    <div className="text-xs font-black text-slate-800 uppercase tracking-wide">
                      {currentLang === 'zh' ? '整体评分分布' : 'Overall Rating Distribution'}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-1">
                      {currentLang === 'zh' ? '汇总所有评分题目的回答。' : 'Combined answers across all rating questions.'}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 mt-3">
                      {ratingScores.map((score, scoreIndex) => {
                        const count = overallRatingAnswers.filter(answer => answer === score).length;
                        const percent = overallRatingAnswers.length ? (count / overallRatingAnswers.length) * 100 : 0;
                        return (
                          <div key={score} className="flex items-center gap-1.5 text-[10px] font-bold text-slate-600">
                            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: ratingColors[scoreIndex] }}></span>
                            <span>{score}: {count} ({percent.toFixed(0)}%)</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {questions.map((question, index) => {
                  const answers = responses
                    .map(response => ({
                      response,
                      answer: response.answers[question.id]
                    }))
                    .filter(item => item.answer !== undefined && item.answer !== '');
                  const numericAnswers = answers
                    .map(item => Number(item.answer))
                    .filter(answer => !Number.isNaN(answer));
                  const questionAverage = question.type === 'rating' && numericAnswers.length
                    ? (numericAnswers.reduce((sum, answer) => sum + answer, 0) / numericAnswers.length).toFixed(2)
                    : null;

                  return (
                    <div key={question.id} className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                            {currentLang === 'zh' ? `题目 ${index + 1}` : `Question ${index + 1}`}
                          </div>
                          <div className="text-xs font-bold text-slate-800">{question.prompt}</div>
                        </div>
                        {questionAverage && (
                          <span className="bg-indigo-50 text-indigo-700 border border-indigo-100 rounded-full px-2 py-0.5 text-[10px] font-black whitespace-nowrap">
                            {currentLang === 'zh' ? '平均' : 'Avg'} {questionAverage}
                          </span>
                        )}
                      </div>

                      {question.type === 'rating' ? (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                          <div
                            className="w-24 h-24 rounded-full border-8 border-slate-50 shadow-inner shrink-0"
                            style={{ background: buildPieGradient(numericAnswers) }}
                            title={currentLang === 'zh' ? '单题评分分布' : 'Individual rating distribution'}
                          ></div>
                          <div className="flex-1 space-y-1.5">
                            {ratingScores.map((score, scoreIndex) => {
                              const count = numericAnswers.filter(answer => answer === score).length;
                              const percent = numericAnswers.length ? (count / numericAnswers.length) * 100 : 0;
                              return (
                                <div key={score} className="flex items-center gap-2 text-[10px]">
                                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: ratingColors[scoreIndex] }}></span>
                                  <span className="w-8 font-mono font-bold text-slate-500">{score}</span>
                                  <span className="font-mono text-slate-500">{count} ({percent.toFixed(0)}%)</span>
                                </div>
                              );
                            })}
                            <div className="text-[10px] text-slate-400 font-semibold pt-1">
                              {answers.length} {currentLang === 'zh' ? '份评分回答' : 'rating answers'}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex items-end gap-2">
                            <div className="bg-emerald-500 rounded-t-lg w-14" style={{ height: `${Math.max(20, answers.length * 12)}px` }}></div>
                            <div>
                              <div className="text-lg font-black text-emerald-700">{answers.length}</div>
                              <div className="text-[10px] text-slate-400 font-semibold">
                                {currentLang === 'zh' ? '文字反馈数量' : 'text responses'}
                              </div>
                            </div>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {currentLang === 'zh' ? '个别文字内容请使用 CSV 导出查看。' : 'Use CSV export to review individual text feedback.'}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      );
    })}
  </div>
);
