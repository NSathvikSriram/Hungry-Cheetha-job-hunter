// Dictionaries used to read a resume. Each skill: [canonical name, ...aliases].

export const SKILLS = [
  // languages
  ['C#', 'c sharp'], ['C++'], ['Java'], ['JavaScript', 'es6'], ['TypeScript'], ['Python'], ['Go', 'golang'], ['Rust'], ['PHP'], ['Ruby'],
  ['Kotlin'], ['Swift'], ['Scala'], ['SQL'], ['PL/SQL', 'plsql'], ['T-SQL', 'tsql'], ['Bash', 'shell scripting'], ['PowerShell'], ['MATLAB'],
  // front end
  ['React', 'react.js', 'reactjs'], ['Angular', 'angularjs', 'angular js'], ['Vue', 'vue.js', 'vuejs'], ['Next.js', 'nextjs'], ['Svelte'],
  ['HTML', 'html5'], ['CSS', 'css3'], ['Sass', 'scss'], ['Tailwind', 'tailwind css'], ['Bootstrap'], ['Redux'], ['jQuery'], ['Webpack'], ['React Native'], ['Flutter'],
  // back end
  ['Node.js', 'nodejs', 'node js'], ['Express', 'express.js'], ['.NET', 'dotnet', '.net core', '.net framework'], ['ASP.NET', 'asp.net core', 'asp.net mvc'],
  ['Entity Framework', 'ef core'], ['LINQ'], ['Web API', 'webapi', 'asp.net web api'], ['WCF'], ['Spring Boot'], ['Spring'], ['Django'], ['Flask'], ['FastAPI'],
  ['Laravel'], ['REST API', 'rest apis', 'restful', 'rest'], ['GraphQL'], ['gRPC'], ['Microservices', 'microservice'], ['Kafka'], ['RabbitMQ'], ['SignalR'],
  // data
  ['SQL Server', 'mssql', 'ms sql'], ['Oracle'], ['MySQL'], ['PostgreSQL', 'postgres'], ['MongoDB'], ['Redis'], ['Elasticsearch'], ['Cassandra'], ['DynamoDB'],
  ['Snowflake'], ['Databricks'], ['Spark', 'pyspark', 'apache spark'], ['Hadoop'], ['Airflow'], ['ETL'], ['Power BI', 'powerbi'], ['Tableau'],
  ['Excel', 'ms excel'], ['Pandas'], ['NumPy'],
  // ml
  ['Machine Learning'], ['Deep Learning'], ['TensorFlow'], ['PyTorch'], ['Scikit-learn', 'sklearn'], ['NLP'], ['LLM', 'llms'], ['Generative AI', 'genai', 'gen ai'],
  // cloud / devops
  ['AWS', 'amazon web services'], ['Azure'], ['GCP', 'google cloud'], ['Docker'], ['Kubernetes', 'k8s'], ['Terraform'], ['Jenkins'], ['CI/CD', 'cicd', 'ci cd'],
  ['GitHub Actions'], ['Git'], ['Linux'], ['Ansible'], ['Prometheus'], ['Grafana'],
  // testing & process
  ['Selenium'], ['Cypress'], ['Playwright'], ['JUnit'], ['NUnit'], ['xUnit'], ['Postman'], ['Jest'], ['Unit Testing', 'unit tests'],
  ['Agile'], ['Scrum'], ['Jira'], ['Figma'], ['SAP'], ['Salesforce'], ['Android'], ['iOS'], ['OOP', 'object oriented'], ['Design Patterns'], ['System Design']
];

export const ROLES = [
  'Software Engineer', 'Software Developer', 'Senior Software Engineer', 'Full Stack Developer', 'Frontend Developer', 'Front End Developer', 'Backend Developer',
  'Back End Developer', '.NET Developer', 'Java Developer', 'Python Developer', 'Node.js Developer', 'React Developer', 'Angular Developer', 'Mobile Developer',
  'Android Developer', 'iOS Developer', 'Web Developer', 'Application Developer', 'Technical Lead', 'Tech Lead', 'Team Lead', 'Engineering Manager', 'Solutions Architect',
  'Software Architect', 'DevOps Engineer', 'Cloud Engineer', 'Site Reliability Engineer', 'Data Engineer', 'Data Analyst', 'Data Scientist', 'Business Analyst',
  'BI Developer', 'Machine Learning Engineer', 'AI Engineer', 'QA Engineer', 'Test Engineer', 'Automation Engineer', 'SDET', 'Database Administrator', 'System Administrator',
  'Network Engineer', 'Security Engineer', 'Product Manager', 'Project Manager', 'Program Manager', 'Scrum Master', 'UI/UX Designer', 'UX Designer', 'Product Designer',
  'Technical Support Engineer', 'Consultant', 'Associate Software Engineer', 'Systems Engineer'
];

export const CITIES = [
  ['Hyderabad'], ['Bengaluru', 'bangalore'], ['Chennai'], ['Pune'], ['Mumbai'], ['Delhi', 'new delhi'], ['Noida'], ['Gurugram', 'gurgaon'], ['Kolkata'],
  ['Ahmedabad'], ['Kochi', 'cochin'], ['Coimbatore'], ['Jaipur'], ['Chandigarh'], ['Indore'], ['Thiruvananthapuram', 'trivandrum'], ['Remote']
];
