import fs from 'node:fs';
import path from 'node:path';

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randn(rng) {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function toCsv(headers, rows) {
  const escape = (v) => {
    if (v === null || v === undefined) return '';
    const str = String(v);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  return [headers.join(','), ...rows.map((r) => headers.map((h) => escape(r[h])).join(','))].join('\n') + '\n';
}

function generateClinicalDataset() {
  const rng = createRng(4201);
  const chestPainTypes = ['asymptomatic', 'atypical_angina', 'non_anginal', 'typical_angina'];
  const ecgTypes = ['normal', 'st_t_abnormality', 'lv_hypertrophy'];
  const smokingStatuses = ['never', 'former', 'current'];
  const rows = [];

  for (let i = 0; i < 420; i++) {
    const age = Math.round(32 + rng() * 44);
    const bmi = Number((20 + rng() * 16 + (age - 45) * 0.04).toFixed(1));
    const resting_bp = Math.round(105 + rng() * 65 + (age - 45) * 0.35);
    const cholesterol = Math.round(155 + rng() * 165 + (bmi - 26) * 2.1);
    const max_heart_rate = Math.round(195 - age * 0.72 + randn(rng) * 14);
    const st_depression = Number(Math.max(0, (rng() * 3.8 + randn(rng) * 0.4)).toFixed(2));
    const fasting_glucose = Math.round(78 + rng() * 88 + (bmi - 25) * 1.3);
    const chest_pain_type = chestPainTypes[Math.floor(rng() * chestPainTypes.length)];
    const ecg_resting = ecgTypes[Math.floor(rng() * ecgTypes.length)];
    const exercise_angina = rng() < 0.36 ? 'yes' : 'no';
    const smoking_status = smokingStatuses[Math.floor(rng() * smokingStatuses.length)];

    // Nonlinear risk score + realistic clinical noise (causes unregularized deep MLP to overfit noise)
    let logit =
      -2.2 +
      0.042 * (age - 52) +
      0.025 * (resting_bp - 132) +
      0.011 * (cholesterol - 230) -
      0.026 * (max_heart_rate - 145) +
      0.72 * st_depression +
      0.015 * (fasting_glucose - 108) +
      0.04 * (bmi - 27) +
      (chest_pain_type === 'asymptomatic' ? 1.15 : chest_pain_type === 'atypical_angina' ? 0.35 : -0.45) +
      (ecg_resting === 'lv_hypertrophy' ? 0.55 : ecg_resting === 'st_t_abnormality' ? 0.3 : -0.2) +
      (exercise_angina === 'yes' ? 0.95 : -0.3) +
      (smoking_status === 'current' ? 0.65 : smoking_status === 'former' ? 0.15 : -0.25) +
      0.35 * Math.sin((age - 40) / 10) * (st_depression - 1.2) +
      randn(rng) * 0.55;

    // Add 3 spurious/weakly noisy markers? No, keep clean clinical features + realistic Bayes overlap
    const prob = 1 / (1 + Math.exp(-logit));
    const high_risk = rng() < prob ? 1 : 0;

    const row = {
      age,
      bmi,
      resting_bp,
      cholesterol,
      max_heart_rate,
      st_depression,
      fasting_glucose,
      chest_pain_type,
      ecg_resting,
      exercise_angina,
      smoking_status,
      high_risk,
    };

    // Inject ~9% realistic missing values across features (not target)
    if (rng() < 0.04) row.cholesterol = '';
    if (rng() < 0.03) row.bmi = '';
    if (rng() < 0.03) row.fasting_glucose = '';
    if (rng() < 0.025) row.smoking_status = '';
    if (rng() < 0.02) row.ecg_resting = '';

    rows.push(row);
  }

  // Inject 14 exact duplicate records to test duplicate detection & removal
  for (let d = 0; d < 14; d++) {
    const idx = Math.floor(rng() * 350);
    rows.push({ ...rows[idx] });
  }

  return {
    filename: 'clinical_cardio_risk.csv',
    headers: [
      'age',
      'bmi',
      'resting_bp',
      'cholesterol',
      'max_heart_rate',
      'st_depression',
      'fasting_glucose',
      'chest_pain_type',
      'ecg_resting',
      'exercise_angina',
      'smoking_status',
      'high_risk',
    ],
    rows,
  };
}

function generateChurnDataset() {
  const rng = createRng(8817);
  const contracts = ['month_to_month', 'one_year', 'two_year'];
  const internets = ['fiber_optic', 'dsl', 'none'];
  const payments = ['electronic_check', 'mailed_check', 'bank_transfer', 'credit_card'];
  const rows = [];

  for (let i = 0; i < 460; i++) {
    const tenure_months = Math.round(1 + rng() * 71);
    const internet_service = internets[Math.floor(rng() * internets.length)];
    const contract_type = contracts[Math.floor(rng() * contracts.length)];
    const payment_method = payments[Math.floor(rng() * payments.length)];
    const paperless_billing = rng() < 0.6 ? 'yes' : 'no';
    const monthly_charges = Number(
      (
        (internet_service === 'fiber_optic' ? 74 : internet_service === 'dsl' ? 49 : 22) +
        rng() * 38
      ).toFixed(2)
    );
    const total_charges = Number((tenure_months * monthly_charges * (0.94 + rng() * 0.12)).toFixed(2));
    const support_tickets = Math.max(0, Math.round(rng() * 5 + (internet_service === 'fiber_optic' ? 0.7 : 0)));
    const avg_monthly_gb = Number((internet_service === 'none' ? 2 + rng() * 6 : 25 + rng() * 240).toFixed(1));

    const logit =
      -0.75 -
      0.045 * tenure_months +
      0.028 * (monthly_charges - 62) +
      0.42 * support_tickets +
      (contract_type === 'month_to_month' ? 1.3 : contract_type === 'one_year' ? -0.35 : -1.25) +
      (internet_service === 'fiber_optic' ? 0.75 : internet_service === 'none' ? -0.8 : 0.0) +
      (payment_method === 'electronic_check' ? 0.55 : -0.2) +
      (paperless_billing === 'yes' ? 0.3 : -0.15) -
      0.004 * avg_monthly_gb +
      randn(rng) * 0.55;

    const prob = 1 / (1 + Math.exp(-logit));
    const churn = rng() < prob ? 'yes' : 'no';

    const row = {
      tenure_months,
      monthly_charges,
      total_charges,
      support_tickets,
      avg_monthly_gb,
      contract_type,
      internet_service,
      payment_method,
      paperless_billing,
      churn,
    };

    if (rng() < 0.04) row.total_charges = '';
    if (rng() < 0.03) row.avg_monthly_gb = '';
    if (rng() < 0.025) row.payment_method = '';

    rows.push(row);
  }

  for (let d = 0; d < 16; d++) {
    rows.push({ ...rows[Math.floor(rng() * 400)] });
  }

  return {
    filename: 'telecom_customer_churn.csv',
    headers: [
      'tenure_months',
      'monthly_charges',
      'total_charges',
      'support_tickets',
      'avg_monthly_gb',
      'contract_type',
      'internet_service',
      'payment_method',
      'paperless_billing',
      'churn',
    ],
    rows,
  };
}

function generateCreditDataset() {
  const rng = createRng(9931);
  const employments = ['salaried', 'self_employed', 'contractor', 'unemployed'];
  const homes = ['rent', 'mortgage', 'own'];
  const purposes = ['debt_consolidation', 'home_improvement', 'small_business', 'education', 'auto'];
  const rows = [];

  for (let i = 0; i < 440; i++) {
    const annual_income = Math.round(24000 + rng() * 130000);
    const loan_amount = Math.round(3500 + rng() * 38000);
    const interest_rate = Number((5.2 + rng() * 19.5).toFixed(2));
    const dti_ratio = Number((4 + rng() * 36).toFixed(2));
    const delinquencies_2yr = rng() < 0.72 ? 0 : Math.ceil(rng() * 4);
    const credit_age_yrs = Math.round(1 + rng() * 26);
    const employment_type = employments[Math.floor(rng() * employments.length)];
    const home_ownership = homes[Math.floor(rng() * homes.length)];
    const loan_purpose = purposes[Math.floor(rng() * purposes.length)];

    const logit =
      -1.35 -
      0.000018 * (annual_income - 65000) +
      0.000038 * (loan_amount - 16000) +
      0.13 * (interest_rate - 13) +
      0.068 * (dti_ratio - 18) +
      0.62 * delinquencies_2yr -
      0.045 * credit_age_yrs +
      (employment_type === 'unemployed' ? 1.25 : employment_type === 'self_employed' ? 0.35 : -0.25) +
      (home_ownership === 'rent' ? 0.4 : home_ownership === 'own' ? -0.45 : -0.1) +
      (loan_purpose === 'small_business' ? 0.6 : loan_purpose === 'debt_consolidation' ? 0.25 : -0.15) +
      randn(rng) * 0.55;

    const prob = 1 / (1 + Math.exp(-logit));
    const default_risk = rng() < prob ? 1 : 0;

    const row = {
      annual_income,
      loan_amount,
      interest_rate,
      dti_ratio,
      delinquencies_2yr,
      credit_age_yrs,
      employment_type,
      home_ownership,
      loan_purpose,
      default_risk,
    };

    if (rng() < 0.04) row.annual_income = '';
    if (rng() < 0.03) row.dti_ratio = '';
    if (rng() < 0.025) row.employment_type = '';

    rows.push(row);
  }

  for (let d = 0; d < 12; d++) {
    rows.push({ ...rows[Math.floor(rng() * 380)] });
  }

  return {
    filename: 'credit_default_risk.csv',
    headers: [
      'annual_income',
      'loan_amount',
      'interest_rate',
      'dti_ratio',
      'delinquencies_2yr',
      'credit_age_yrs',
      'employment_type',
      'home_ownership',
      'loan_purpose',
      'default_risk',
    ],
    rows,
  };
}

const outDir = path.resolve(process.cwd(), 'datasets');
fs.mkdirSync(outDir, { recursive: true });

for (const ds of [generateClinicalDataset(), generateChurnDataset(), generateCreditDataset()]) {
  const filePath = path.join(outDir, ds.filename);
  fs.writeFileSync(filePath, toCsv(ds.headers, ds.rows), 'utf8');
  console.log(`Generated ${ds.filename} (${ds.rows.length} rows)`);
}
