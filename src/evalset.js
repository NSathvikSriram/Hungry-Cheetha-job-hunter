// Baseline task set for comparing models: synthetic resumes with the answer we expect.
// Task = "extract roles, skills, years and city from resume text as schema-valid JSON".
import { roleOverlap } from './match.js';

export const SAMPLES = [
  { id: 'java-backend', text: `Ravi Kumar — Senior Java Developer, Hyderabad
6 years experience. Built microservices with Java, Spring Boot and Kafka for a payments platform.
Deployed on AWS (EC2, S3) with Docker and Kubernetes. Databases: PostgreSQL, Redis.`,
    expect: { roles: ['Java Developer'], skills: ['Java', 'Spring Boot', 'Kafka', 'AWS', 'Docker', 'Kubernetes', 'PostgreSQL', 'Redis'], years: 6, location: 'Hyderabad' } },
  { id: 'frontend', text: `Ananya Rao | Frontend Engineer | Bengaluru
4 years building web apps with React, TypeScript and Redux. Styling with Tailwind CSS. Unit tests with Jest.
Improved Lighthouse performance score from 55 to 92. Worked with REST and GraphQL APIs.`,
    expect: { roles: ['Frontend Engineer'], skills: ['React', 'TypeScript', 'Redux', 'Tailwind CSS', 'Jest', 'GraphQL'], years: 4, location: 'Bengaluru' } },
  { id: 'data-analyst', text: `Meera Nair — Data Analyst, Chennai
3 years of experience. SQL, Python (pandas, NumPy), Power BI and Tableau dashboards.
Automated weekly reporting with Excel macros, cutting effort by 70%. Strong in A/B testing and statistics.`,
    expect: { roles: ['Data Analyst'], skills: ['SQL', 'Python', 'pandas', 'NumPy', 'Power BI', 'Tableau', 'Excel'], years: 3, location: 'Chennai' } },
  { id: 'devops', text: `Karthik S, DevOps Engineer, Pune. 7 years in infrastructure.
Terraform, Ansible, Jenkins, GitHub Actions, Docker, Kubernetes, Helm, Prometheus and Grafana.
Managed multi-account AWS and Azure environments. Linux administration and Bash scripting.`,
    expect: { roles: ['DevOps Engineer'], skills: ['Terraform', 'Ansible', 'Jenkins', 'GitHub Actions', 'Docker', 'Kubernetes', 'Prometheus', 'Grafana', 'AWS', 'Azure', 'Linux'], years: 7, location: 'Pune' } },
  { id: 'ml-engineer', text: `Priya Menon | Machine Learning Engineer | Mumbai
5 years. PyTorch, TensorFlow, scikit-learn, Hugging Face Transformers. Built recommendation and NLP models.
Productionised models with FastAPI, Docker and MLflow on GCP.`,
    expect: { roles: ['Machine Learning Engineer'], skills: ['PyTorch', 'TensorFlow', 'scikit-learn', 'FastAPI', 'Docker', 'MLflow', 'GCP'], years: 5, location: 'Mumbai' } },
  { id: 'qa', text: `Suresh Babu — QA Automation Engineer, Noida
8 years in testing. Selenium, Cypress, Playwright, TestNG, Postman, JMeter. CI with Jenkins.
Wrote API and UI test frameworks in Java and JavaScript. ISTQB certified.`,
    expect: { roles: ['QA Automation Engineer'], skills: ['Selenium', 'Cypress', 'Playwright', 'TestNG', 'Postman', 'JMeter', 'Jenkins', 'Java', 'JavaScript'], years: 8, location: 'Noida' } },
  { id: 'fullstack-fresher', text: `Divya Reddy. Full Stack Developer (fresher), Hyderabad.
Internship (6 months) and 2 academic projects. Node.js, Express, MongoDB, React, HTML, CSS.
Built an e-commerce site with JWT authentication.`,
    expect: { roles: ['Full Stack Developer'], skills: ['Node.js', 'Express', 'MongoDB', 'React', 'HTML', 'CSS'], years: 0.5, location: 'Hyderabad' } },
  { id: 'product-manager', text: `Arjun Verma — Product Manager, Gurugram
9 years across fintech and e-commerce. Roadmapping, PRDs, Jira, Figma, SQL, Mixpanel, stakeholder management.
Led a team of 12 and launched 3 products reaching 2M users.`,
    expect: { roles: ['Product Manager'], skills: ['Jira', 'Figma', 'SQL', 'Mixpanel'], years: 9, location: 'Gurugram' } }
];

const key = s => String(s).toLowerCase().replace(/[^a-z0-9+#.]/g, '');

/** Score one extracted profile against what we expect. */
export function scoreSample(profile, expect) {
  const got = new Set((profile.skills || []).map(key));
  const hit = expect.skills.filter(s => got.has(key(s))).length;
  const skillRecall = expect.skills.length ? hit / expect.skills.length : 1;
  const roleOk = (profile.roles || []).some(r => roleOverlap(r, expect.roles) >= 0.5);
  const yearsOk = profile.experience != null && Math.abs(Number(profile.experience) - expect.years) <= 1;
  // "Success" = the answer is usable: right role, years close, and most expected skills found.
  return { skillRecall, roleOk, yearsOk, success: roleOk && yearsOk && skillRecall >= 0.75 };
}
