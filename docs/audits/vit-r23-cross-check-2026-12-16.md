# VIT R23 cross-check: live database vs official list

Date: 2026-12-16. Read-only snapshot. After it was taken, the 6 internship subjects that already existed were assigned (16 Dec). The 12 internship codes listed as missing were merged into other internship subjects on 4 Dec (see `previousCodes`).

- Official list: `r23_subjects_and_consistency_report.md` (623 department-semester rows, 352 unique codes)
- Live data: VIT `subjects` (387 R23) and `subjectSemesterAssignments` (792 active R23)

## Summary

| Change needed | Count |
|---|---:|
| 1. Official codes to create (no subject in the database) | 41 |
| 2. Subjects sharing a duplicate code | 11 |
| 3. Names that differ on the same code | 2 |
| 4. Credits that differ | 0 |
| 5. Assignments to move to the official code (same department + semester, matched by name) | 80 |
| 6. Official rows with no assignment at all | 30 |
| 7. Assignments not in the official list for that department + semester | 199 |
| 8. Subjects whose code is not in the official list | 76 |
| Already correct (department + semester + code all match) | 513 of 623 |

## 1. Create these official subjects
| Code | Name | Credits | Needed in |
|---|---|---|---|
| 23AD7T07 | Robotic Process Automation | 3 | AI&DS 4-1 |
| 23AM5I01 | Community Service Internship | 2 | AI&ML 3-1 |
| 23AM7T01 | Reinforcement Learning | 3 | AI&ML 4-1 |
| 23AM7T03 | Quantum Computing | 3 | AI&ML 4-1 |
| 23BS2P05 | HEALTH AND WELLNESS, YOGA AND SPORTS | 0.5 | CIVIL 1-2, CSE 1-2, IT 1-2, CS&BS 1-2 |
| 23BS2P06 | NSS/NCC/SCOUTS & GUIDES/COMMUNITY SERVICE | 0.5 | EEE 1-2, ME 1-2, ECE 1-2, AI&DS 1-2, AI&ML 1-2 |
| 23CB5I01 | Community Service Internship | 2 | CS&BS 3-1 |
| 23CE5I01 | Community Service Internship | 2 | CIVIL 3-1 |
| 23CE7P01 | Revit Architecture | 2 | CIVIL 4-1 |
| 23CE7T08 | Railways and Airport Engineering | 3 | CIVIL 4-1 |
| 23CS5I01 | Community Service Internship | 2 | CSE 3-1 |
| 23CS7I01 | Evaluation of Industry Internship/Mini Project | 2 | CSE 4-1 |
| 23CS7T06 | Agile Methodologies | 3 | CSE 4-1 |
| 23CS7T09 | Quantum Computing | 3 | CSE 4-1 |
| 23EC5I01 | Community Service Internship | 2 | ECE 3-1 |
| 23EC7P01 | Digital Signal and Image Processing Lab | 2 | ECE 4-1 |
| 23EC7T01 | Cellular & Mobile Communications | 3 | ECE 4-1 |
| 23EC7T02 | Low Power VLSI Design | 3 | ECE 4-1 |
| 23EC7T08 | Digital Image Processing | 3 | ECE 4-1 |
| 23EE5I01 | Community Service Internship | 2 | EEE 3-1 |
| 23EE7I01 | Evaluation of Industry Internship | 2 | EEE 4-1 |
| 23EE7P01 | Power Systems Simulation Lab | 2 | EEE 4-1 |
| 23EE7T01 | Power System Operation and Control | 3 | EEE 4-1 |
| 23EE7T04 | Electrical Distribution System | 3 | EEE 4-1 |
| 23EE7T05 | Electric Vehicles | 3 | EEE 4-1 |
| 23HS7T01 | Advance Construction management | 2 | CIVIL 4-1 |
| 23HS7T02 | Energy Management & Auditing | 2 | EEE 4-1 |
| 23HS7T03 | Operations Research | 2 | ME 4-1 |
| 23HS7T04 | Management Science | 2 | ECE 4-1 |
| 23HS7T06 | Operations Management | 2 | CS&BS 4-1 |
| 23IT5I01 | Community Service Internship | 2 | IT 3-1 |
| 23IT7I01 | Evaluation of Industry Internship / MiniProject | 2 | IT 4-1 |
| 23IT7T09 | MOOC Swayam / NPTEL course | 3 | IT 4-1 |
| 23ME5I01 | Community Service Internship | 2 | ME 3-1 |
| 23ME7I01 | Evaluation of Industry Internship | 2 | ME 4-1 |
| 23ME7P02 | Mechatronics Lab | 2 | ME 4-1 |
| 23ME7T02 | Mechatronics | 3 | ME 4-1 |
| 23ME7T07 | Smart Manufacturing | 3 | ME 4-1 |
| 23OE7T02 | Environmental Impact Assessment | 3 | CSE 4-1, AI&DS 4-1, AI&ML 4-1 |
| 23OE7T20 | Principles of Operating Systems | 3 | ECE 4-1 |
| 23OE7T24 | Swayam / NPTEL Course | 3 | EEE 4-1, ME 4-1 |

## 2. Merge duplicate codes
Keep one subject per code and move the other's assignments to it. Non-teaching subjects may share a code on purpose; leave those.

| Code | Name | Credits | Semester assignments | Document ID |
|---|---|---|---|---|
| PE | Prompt Engineering | 2 | 4 | cs_122b2581bbf4e60a0f47970c |
| PE | Prompt Engineering / SWAYAM Plus - Certificate program in Prompt Engineering and ChatGPT | 2 | 1 | cs_a99cbc34ca8c339c5f8b1eb2 |
| IOT | Internet of Things | 3 | 1 | cs_2428c962b03f9b281be94685 |
| IOT | Internet of Things | 3 | 1 | cs_b91507a42368c1e03ba31e09 |
| HRPM | Human Resources & Project Management | 2 | 2 | cs_2464ada83a0ac2237937e133 |
| HRPM | Human Resource & Project Management | 2 | 2 | cs_8d215d10022f248008e8e799 |
| SADP | Software Architecture & Design Patterns | 3 | 1 | cs_39c2340be7d97bc36f164313 |
| SADP | Software Architecture & Design Patterns (PE-IV) | 3 | 2 | cs_8723882438df5454dc36abb8 |
| DL | Deep Learning | 3 | 1 | cs_7245623c422cd3465c4c3d97 |
| DL | Deep Learning | 3 | 1 | cs_7e0a6441cffb5446f62831ed |
| DL | Deep Learning | 3 | 1 | cs_e85433f65976b297ebadc452 |

## 3. Fix names
Use the official name, except where the row is flagged: there, check which subject is really taught before renaming.

| Code | Official name | Database name | Kind |
|---|---|---|---|
| 23EC5P03 | Applications of Lab view for Instrumentation & Communications | Applications of LabVIEW for Instrumentation & Communications | Wording |
| 23IT5T04 | 12 week MOOC Swayam/ NPTEL course recommended by the BoS | Data Warehousing and Data Mining | **Looks like a different subject** |

## 4. Fix credits
None.

## 5. Move assignments to the official code
Matched by name or acronym within the same department and semester. Confirm each pair before applying.

| Dept | Sem | Now: code | Now: name | Change to | Official name |
|---|---|---|---|---|---|
| AI&DS | 1-2 | 23BS1P06 | NSS/NCC/SCOUTS & GUIDES/COMMUNITY SERVICE | 23BS2P06 | NSS/NCC/SCOUTS & GUIDES/COMMUNITY SERVICE |
| AI&DS | 4-1 | DL | Deep Learning | 23AD7T01 | Deep Learning |
| AI&DS | 4-1 | DEVOPS | DevOps | 23AD7T03 | DevOps |
| AI&DS | 4-1 | RPA | Robotic Process Automation | 23AD7T07 | Robotic Process Automation |
| AI&DS | 4-1 | PE | Prompt Engineering | 23AD7P01 | Prompt Engineering |
| AI&DS | 4-1 | COI | Constitution of India | 23HS7A01 | Constitution of India |
| AI&DS | 4-1 | HRPM | Human Resource & Project Management | 23HS7T05 | Human Resources & Project Management |
| AI&ML | 1-2 | 23BS1P06 | NSS/NCC/SCOUTS & GUIDES/COMMUNITY SERVICE | 23BS2P06 | NSS/NCC/SCOUTS & GUIDES/COMMUNITY SERVICE |
| AI&ML | 4-1 | RL | Reinforcement Learning | 23AM7T01 | Reinforcement Learning |
| AI&ML | 4-1 | QC | Quantum Computing | 23AM7T03 | Quantum Computing |
| AI&ML | 4-1 | BDA | Big Data Analytics | 23AM7T07 | Big Data Analytics |
| AI&ML | 4-1 | EIA | Environmental Impact Assessment | 23OE7T02 | Environmental Impact Assessment |
| AI&ML | 4-1 | PE | Prompt Engineering | 23AM7P01 | Prompt Engineering |
| AI&ML | 4-1 | CI | Constitution of India | 23HS7A01 | Constitution of India |
| AI&ML | 4-1 | HRPM | Human Resource & Project Management | 23HS7T05 | Human Resources & Project Management |
| AI&ML | 4-1 | SWM | Solid Waste Management (OE-IV) | 23OE7T05 | Solid Waste Management |
| CIVIL | 1-2 | 23BS1P05 | HEALTH AND WELLNESS, YOGA AND SPORTS | 23BS2P05 | HEALTH AND WELLNESS, YOGA AND SPORTS |
| CIVIL | 4-1 | GTE-II | Geotechnical Engineering-II | 23CE7T01 | Geotechnical Engineering - II |
| CIVIL | 4-1 | ACM | Advance Construction Management | 23HS7T01 | Advance Construction management |
| CIVIL | 4-1 | RAE | Railways and Airport Engineering | 23CE7T08 | Railways and Airport Engineering |
| CIVIL | 4-1 | PDD | Product Design & Development | 23OE7T12 | Product Design and Development |
| CIVIL | 4-1 | PSE | Principles of Software Engineering | 23OE7T21 | Principles of Software Engineering |
| CIVIL | 4-1 | SEC | Revit Architecture | 23CE7P01 | Revit Architecture |
| CIVIL | 4-1 | COI | Constitution of India | 23HS7A01 | Constitution of India |
| CS&BS | 1-2 | 23BS1P05 | HEALTH AND WELLNESS, YOGA AND SPORTS | 23BS2P05 | HEALTH AND WELLNESS, YOGA AND SPORTS |
| CS&BS | 4-1 | SADP | Software Architecture & Design Patterns | 23CB7T01 | Software Architecture & Design Patterns |
| CS&BS | 4-1 | OM | Operations Management | 23HS7T06 | Operations Management |
| CS&BS | 4-1 | DL | Deep Learning | 23IT7T02 | Deep Learning |
| CS&BS | 4-1 | DV | Data Visualization | 23CB7T05 | Data Visualization |
| CS&BS | 4-1 | PDD | Product Design & Development | 23OE7T12 | Product Design and Development |
| CS&BS | 4-1 | PE | Prompt Engineering | 23CB7P01 | Prompt Engineering |
| CS&BS | 4-1 | CI | Constitution of India | 23HS7A01 | Constitution of India |
| CS&BS | 4-1 | SWM | Solid Waste Management (OE-IV) | 23OE7T05 | Solid Waste Management |
| CSE | 1-1 | 23BS2T01 | COMMUNICATIVE ENGLISH | 23BS1T01 | COMMUNICATIVE ENGLISH |
| CSE | 1-2 | 23BS1P05 | HEALTH AND WELLNESS, YOGA AND SPORTS | 23BS2P05 | HEALTH AND WELLNESS, YOGA AND SPORTS |
| CSE | 4-1 | DL | Deep Learning | 23CS7T01 | Deep Learning |
| CSE | 4-1 | HRPM | Human Resources & Project Management | 23HS7T05 | Human Resources & Project Management |
| CSE | 4-1 | IOT | Internet of Things | 23CS7T04 | Internet of Things |
| CSE | 4-1 | AM | Agile Methodologies | 23CS7T06 | Agile Methodologies |
| CSE | 4-1 | QC | Quantum Computing | 23CS7T09 | Quantum Computing |
| CSE | 4-1 | EIA | Environmental Impact Assessment | 23OE7T02 | Environmental Impact Assessment |
| CSE | 4-1 | COI | Constitution of India | 23HS7A01 | Constitution of India |
| CSE | 4-1 | SADP | Software Architecture & Design Patterns (PE-IV) | 23CS7T02 | Software Architecture & Design Patterns |
| CSE | 4-1 | SWM | Solid Waste Management (OE-IV) | 23OE7T05 | Solid Waste Management |
| CSE | 4-1 | PE | Prompt Engineering / SWAYAM Plus - Certificate program in Prompt Engineering and ChatGPT | 23CS7P01 | Prompt Engineering |
| ECE | 1-2 | 23BS1P06 | NSS/NCC/SCOUTS & GUIDES/COMMUNITY SERVICE | 23BS2P06 | NSS/NCC/SCOUTS & GUIDES/COMMUNITY SERVICE |
| ECE | 4-1 | CMC | Cellular & Mobile Communications | 23EC7T01 | Cellular & Mobile Communications |
| ECE | 4-1 | MS | Management Science | 23HS7T04 | Management Science |
| ECE | 4-1 | VLSI | Low Power VLSI Design | 23EC7T02 | Low Power VLSI Design |
| ECE | 4-1 | DIP | Digital Image Processing | 23EC7T08 | Digital Image Processing |
| ECE | 4-1 | OS | Principles of Operating Systems | 23OE7T20 | Principles of Operating Systems |
| ECE | 4-1 | SE | Principles of Software Engineering | 23OE7T21 | Principles of Software Engineering |
| ECE | 4-1 | DS-DIP-LAB | Digital Signal and Image Processing Lab | 23EC7P01 | Digital Signal and Image Processing Lab |
| ECE | 4-1 | COI | Constitution of India | 23HS7A01 | Constitution of India |
| EEE | 1-2 | 23BS1P06 | NSS/NCC/SCOUTS & GUIDES/COMMUNITY SERVICE | 23BS2P06 | NSS/NCC/SCOUTS & GUIDES/COMMUNITY SERVICE |
| EEE | 4-1 | PSOC | Power System Operation and Control | 23EE7T01 | Power System Operation and Control |
| EEE | 4-1 | EACM | Energy Management & Auditing | 23HS7T02 | Energy Management & Auditing |
| EEE | 4-1 | EDS | Electrical Distribution System | 23EE7T04 | Electrical Distribution System |
| EEE | 4-1 | EV | Electric Vehicles | 23EE7T05 | Electric Vehicles |
| EEE | 4-1 | POSE | Principles of Software Engineering | 23OE7T21 | Principles of Software Engineering |
| EEE | 4-1 | PSS-LAB | Power Systems Simulation Lab | 23EE7P01 | Power Systems Simulation Lab |
| EEE | 4-1 | CI | Constitution of India | 23HS7A01 | Constitution of India |
| IT | 1-2 | 23BS1P05 | HEALTH AND WELLNESS, YOGA AND SPORTS | 23BS2P05 | HEALTH AND WELLNESS, YOGA AND SPORTS |
| IT | 4-1 | IOT | Internet of Things | 23IT7T01 | Internet of Things |
| IT | 4-1 | HRPM | Human Resources & Project Management | 23HS7T05 | Human Resources & Project Management |
| IT | 4-1 | BDA | Big Data Analytics | 23IT7T06 | Big Data Analytics |
| IT | 4-1 | PDD | Product Design & Development | 23OE7T12 | Product Design and Development |
| IT | 4-1 | PE | Prompt Engineering | 23IT7P01 | Prompt Engineering |
| IT | 4-1 | CI | Constitution of India | 23HS7A01 | Constitution of India |
| IT | 4-1 | SADP | Software Architecture & Design Patterns (PE-IV) | 23CS7T02 | Software Architecture & Design Patterns |
| IT | 4-1 | SWM | Solid Waste Management (OE-IV) | 23OE7T05 | Solid Waste Management |
| ME | 1-2 | 23BS1P06 | NSS/NCC/SCOUTS & GUIDES/COMMUNITY SERVICE | 23BS2P06 | NSS/NCC/SCOUTS & GUIDES/COMMUNITY SERVICE |
| ME | 4-1 | CAD/CAM | CAD/CAM | 23ME7T01 | CAD / CAM |
| ME | 4-1 | OR | Operations Research | 23HS7T03 | Operations Research |
| ME | 4-1 | MECTR | Mechatronics | 23ME7T02 | Mechatronics |
| ME | 4-1 | SM | Smart Manufacturing | 23ME7T07 | Smart Manufacturing |
| ME | 4-1 | CAD/CAM-LAB | CAD/CAM Lab | 23ME7P01 | CAD / CAM Lab |
| ME | 4-1 | MECH-LAB | Mechatronics Lab | 23ME7P02 | Mechatronics Lab |
| ME | 4-1 | COI | Constitution of India | 23HS7A01 | Constitution of India |
| ME | 4-1 | SWM | Solid Waste Management (OE-IV) | 23OE7T05 | Solid Waste Management |

## 6. Official subjects not assigned
| Dept | Sem | Code | Official name | Credits |
|---|---|---|---|---|
| AI&DS | 3-1 | 23AD5I01 | Community Service Internship | 2 |
| AI&DS | 3-2 | 23OE6T05 | Fundamentals of Electric Vehicles | 3 |
| AI&DS | 4-1 | 23OE7T02 | Environmental Impact Assessment | 3 |
| AI&DS | 4-1 | 23OE7T05 | Solid Waste Management | 3 |
| AI&DS | 4-1 | 23AD7I01 | Evaluation of Industry Internship/mini project | 2 |
| AI&ML | 3-1 | 23AM5I01 | Community Service Internship | 2 |
| AI&ML | 4-1 | 23AM7I01 | Evaluation of Industry Internship / MiniProject | 2 |
| CIVIL | 3-1 | 23CE5I01 | Community Service Internship | 2 |
| CIVIL | 4-1 | 23CE7T05 | Swayam / NPTEL Course | 3 |
| CIVIL | 4-1 | 23CE7I01 | Industry Internship | 2 |
| CS&BS | 3-1 | 23OE5T01 | Green Buildings | 3 |
| CS&BS | 3-1 | 23CB5I01 | Community Service Internship | 2 |
| CS&BS | 4-1 | 23CB7I01 | Evaluation of Industry Internship / Mini Project | 2 |
| CSE | 3-1 | 23CS5I01 | Community Service Internship | 2 |
| CSE | 4-1 | 23CS7I01 | Evaluation of Industry Internship/Mini Project | 2 |
| ECE | 3-1 | 23EC5I01 | Community Service Internship | 2 |
| ECE | 4-1 | 23EC7I01 | Evaluation of Industry Internship | 2 |
| EEE | 3-1 | 23OE5T10 | Object Oriented Programming through Java | 3 |
| EEE | 3-1 | 23EE5I01 | Community Service Internship | 2 |
| EEE | 3-2 | 23OE6T04 | Principles of Database Management Systems | 3 |
| EEE | 4-1 | 23OE7T24 | Swayam / NPTEL Course | 3 |
| EEE | 4-1 | 23EE7I01 | Evaluation of Industry Internship | 2 |
| IT | 3-1 | 23OE5T01 | Green Buildings | 3 |
| IT | 3-1 | 23IT5I01 | Community Service Internship | 2 |
| IT | 4-1 | 23IT7T05 | MOOC Swayam / NPTEL course | 3 |
| IT | 4-1 | 23IT7T09 | MOOC Swayam / NPTEL course | 3 |
| IT | 4-1 | 23IT7I01 | Evaluation of Industry Internship / MiniProject | 2 |
| ME | 3-1 | 23ME5I01 | Community Service Internship | 2 |
| ME | 4-1 | 23OE7T24 | Swayam / NPTEL Course | 3 |
| ME | 4-1 | 23ME7I01 | Evaluation of Industry Internship | 2 |

## 7. Assigned but not in the official list
May be valid (Library, CRT, Counselling, extra electives) or misplaced. Review, do not bulk-delete.

| Dept | Sem | Code | Name | Credits |
|---|---|---|---|---|
| AI&DS | 1-1 | 23BS1P06 | NSS/NCC/SCOUTS & GUIDES/COMMUNITY SERVICE | 0.5 |
| AI&DS | 1-1 | 23CE1T01 | BASIC CIVIL & MECHANICAL ENGINEERING | 3 |
| AI&DS | 1-1 | 23BS1P01 | COMMUNICATIVE ENGLISH LAB | 1 |
| AI&DS | 1-1 | 23BS1T03 | CHEMISTRY | 3 |
| AI&DS | 1-1 | 23ME1P01 | ENGINEERING WORKSHOP | 1.5 |
| AI&DS | 1-1 | 23BS1P03 | CHEMISTRY LAB | 1 |
| AI&DS | 1-1 | 23BS1T01 | COMMUNICATIVE ENGLISH | 2 |
| AI&DS | 2-1 | LIBRARY | Library | 0 |
| AI&DS | 2-1 | 23CS3P01 | Database Management Systems Lab | 1.5 |
| AI&DS | 2-1 | SPORTS | Sports | 0 |
| AI&DS | 2-1 | CRT | CRT | 0 |
| AI&DS | 2-1 | MENTORING | Mentoring | 0 |
| AI&DS | 2-2 | WNF | Winnify | 0 |
| AI&DS | 2-2 | LIBRARY | Library | 0 |
| AI&DS | 2-2 | SPORTS | Sports | 0 |
| AI&DS | 2-2 | COUNSELLING | Counselling | 0 |
| AI&DS | 2-2 | SEMINAR | Seminar | 0 |
| AI&DS | 3-1 | MENTORING | Mentoring | 0 |
| AI&DS | 3-1 | SEMINAR | Seminar | 0 |
| AI&DS | 3-2 | LIBRARY | Library | 0 |
| AI&DS | 3-2 | H/M | Honors/Minors | 0 |
| AI&DS | 3-2 | SPORTS | Sports | 0 |
| AI&DS | 3-2 | COUNSELLING | Counselling | 0 |
| AI&DS | 3-2 | 23OE6T03 | Water Supply Systems | 3 |
| AI&DS | 3-2 | SEMINAR | Seminar | 0 |
| AI&DS | 4-1 | OE-4 | Open Elective-IV | 3 |
| AI&DS | 4-1 | OE-3 | Open Elective-III | 3 |
| AI&DS | 4-1 | MENTORING | Mentoring | 0 |
| AI&ML | 2-1 | LIBRARY | Library | 0 |
| AI&ML | 2-1 | H/M | Honors/Minors | 0 |
| AI&ML | 2-1 | MENTORING | Mentoring | 0 |
| AI&ML | 2-1 | SEMINAR | Seminar | 0 |
| AI&ML | 2-2 | WNF | Winnify | 0 |
| AI&ML | 2-2 | LIBRARY | Library | 0 |
| AI&ML | 2-2 | SPORTS | Sports | 0 |
| AI&ML | 2-2 | COUNSELLING | Counselling | 0 |
| AI&ML | 2-2 | SEMINAR | Seminar | 0 |
| AI&ML | 3-1 | LIBRARY | Library | 0 |
| AI&ML | 3-1 | H/M | Honors/Minors | 0 |
| AI&ML | 3-1 | MENTORING | Mentoring | 0 |
| AI&ML | 3-2 | LIBRARY | Library | 0 |
| AI&ML | 3-2 | H/M | Honors/Minors | 0 |
| AI&ML | 3-2 | SPORTS | Sports | 0 |
| AI&ML | 3-2 | COUNSELLING | Counselling | 0 |
| AI&ML | 3-2 | SEMINAR | Seminar | 0 |
| AI&ML | 4-1 | LIBRARY | Library | 0 |
| AI&ML | 4-1 | H/M | Honors/Minors | 0 |
| AI&ML | 4-1 | MENTORING | Mentoring | 0 |
| AI&ML | 4-1 | GATE | GATE Training | 0 |
| CIVIL | 2-1 | LIBRARY | Library | 0 |
| CIVIL | 2-1 | SPORTS | Sports | 0 |
| CIVIL | 2-1 | COUNSELLING | Counselling | 0 |
| CIVIL | 2-1 | SEMINAR | Seminar | 0 |
| CIVIL | 2-2 | WNF | Winnify | 0 |
| CIVIL | 2-2 | LIBRARY | Library | 0 |
| CIVIL | 2-2 | SPORTS | Sports | 0 |
| CIVIL | 2-2 | COUNSELLING | Counselling | 0 |
| CIVIL | 2-2 | SEMINAR | Seminar | 0 |
| CIVIL | 3-1 | LIBRARY | Library | 0 |
| CIVIL | 3-1 | H/M | Honors/Minors | 0 |
| CIVIL | 3-1 | COUNSELLING | Counselling | 0 |
| CIVIL | 3-1 | SEMINAR | Seminar | 0 |
| CIVIL | 3-2 | LIBRARY | Library | 0 |
| CIVIL | 3-2 | H/M | Honors/Minors | 0 |
| CIVIL | 3-2 | SPORTS | Sports | 0 |
| CIVIL | 3-2 | COUNSELLING | Counselling | 0 |
| CIVIL | 3-2 | SEMINAR | Seminar | 0 |
| CIVIL | 4-1 | H/M | Honors/Minors | 0 |
| CIVIL | 4-1 | COUNSELLING | Counselling | 0 |
| CS&BS | 2-1 | CLUB ACTIVITIES | Club Activities | 0 |
| CS&BS | 2-1 | CRT | CRT | 0 |
| CS&BS | 2-1 | MENTORING | Mentoring | 0 |
| CS&BS | 2-2 | WNF | Winnify | 0 |
| CS&BS | 2-2 | LIBRARY | Library | 0 |
| CS&BS | 2-2 | SPORTS | Sports | 0 |
| CS&BS | 2-2 | COUNSELLING | Counselling | 0 |
| CS&BS | 2-2 | SEMINAR | Seminar | 0 |
| CS&BS | 3-1 | CLUB ACTIVITIES | Club Activities | 0 |
| CS&BS | 3-1 | H/M | Honors/Minors | 0 |
| CS&BS | 3-1 | MENTORING | Mentoring | 0 |
| CS&BS | 3-2 | LIBRARY | Library | 0 |
| CS&BS | 3-2 | H/M | Honors/Minors | 0 |
| CS&BS | 3-2 | SPORTS | Sports | 0 |
| CS&BS | 3-2 | COUNSELLING | Counselling | 0 |
| CS&BS | 3-2 | SEMINAR | Seminar | 0 |
| CS&BS | 4-1 | CLUB ACTIVITIES | Club Activities | 0 |
| CS&BS | 4-1 | H/M | Honors/Minors | 0 |
| CS&BS | 4-1 | MENTORING | Mentoring | 0 |
| CSE | 2-1 | COUNSELLING | Counselling | 0 |
| CSE | 2-1 | SEMINAR | Seminar | 0 |
| CSE | 2-2 | WNF | Winnify | 0 |
| CSE | 2-2 | LIBRARY | Library | 0 |
| CSE | 2-2 | SPORTS | Sports | 0 |
| CSE | 2-2 | COUNSELLING | Counselling | 0 |
| CSE | 2-2 | SEMINAR | Seminar | 0 |
| CSE | 3-1 | LIBRARY | Library | 0 |
| CSE | 3-1 | H/M | Honors/Minors | 0 |
| CSE | 3-1 | SPORTS | Sports | 0 |
| CSE | 3-1 | CRT | CRT | 0 |
| CSE | 3-1 | COUNSELLING | Counselling | 0 |
| CSE | 3-1 | SEMINAR | Seminar | 0 |
| CSE | 3-2 | LIBRARY | Library | 0 |
| CSE | 3-2 | H/M | Honors/Minors | 0 |
| CSE | 3-2 | SPORTS | Sports | 0 |
| CSE | 3-2 | COUNSELLING | Counselling | 0 |
| CSE | 3-2 | SEMINAR | Seminar | 0 |
| CSE | 4-1 | PE LAB | Prompt Engineering Lab | 0 |
| CSE | 4-1 | LIBRARY | Library | 0 |
| CSE | 4-1 | H/M | Honors/Minors | 0 |
| CSE | 4-1 | SPORTS | Sports | 0 |
| CSE | 4-1 | CRT | CRT | 0 |
| CSE | 4-1 | COUNSELLING | Counselling | 0 |
| ECE | 2-1 | LIBRARY | Library | 0 |
| ECE | 2-1 | SPORTS | Sports | 0 |
| ECE | 2-1 | COUNSELLING | Counselling | 0 |
| ECE | 2-1 | FRENCH LANGUAGE | French Language | 0 |
| ECE | 2-1 | SEMINAR | Seminar | 0 |
| ECE | 2-2 | WNF | Winnify | 0 |
| ECE | 2-2 | LIBRARY | Library | 0 |
| ECE | 2-2 | SPORTS | Sports | 0 |
| ECE | 2-2 | COUNSELLING | Counselling | 0 |
| ECE | 2-2 | SEMINAR | Seminar | 0 |
| ECE | 3-1 | H/M | Honors/Minors | 0 |
| ECE | 3-1 | COUNSELLING | Counselling | 0 |
| ECE | 3-1 | SEMINAR | Seminar | 0 |
| ECE | 3-2 | LIBRARY | Library | 0 |
| ECE | 3-2 | H/M | Honors/Minors | 0 |
| ECE | 3-2 | SPORTS | Sports | 0 |
| ECE | 3-2 | COUNSELLING | Counselling | 0 |
| ECE | 3-2 | SEMINAR | Seminar | 0 |
| ECE | 4-1 | H/M | Honors/Minors | 0 |
| ECE | 4-1 | COUNSELLING | Counselling | 0 |
| ECE | 4-1 | SEMINAR | Seminar | 0 |
| EEE | 2-1 | LIBRARY | Library | 0 |
| EEE | 2-1 | SPORTS | Sports | 0 |
| EEE | 2-1 | COUNSELLING | Counselling | 0 |
| EEE | 2-1 | SEMINAR | Seminar | 0 |
| EEE | 2-2 | WNF | Winnify | 0 |
| EEE | 2-2 | LIBRARY | Library | 0 |
| EEE | 2-2 | SPORTS | Sports | 0 |
| EEE | 2-2 | COUNSELLING | Counselling | 0 |
| EEE | 2-2 | SEMINAR | Seminar | 0 |
| EEE | 3-1 | LIBRARY | Library | 0 |
| EEE | 3-1 | 23OE5T09 | Entrepreneurship Development & Venture Creation | 3 |
| EEE | 3-1 | H/M | Honors/Minors | 0 |
| EEE | 3-1 | SPORTS | Sports | 0 |
| EEE | 3-1 | GATE | GATE Training | 0 |
| EEE | 3-1 | COUNSELLING | Counselling | 0 |
| EEE | 3-1 | SEMINAR | Seminar | 0 |
| EEE | 3-2 | LIBRARY | Library | 0 |
| EEE | 3-2 | H/M | Honors/Minors | 0 |
| EEE | 3-2 | SPORTS | Sports | 0 |
| EEE | 3-2 | COUNSELLING | Counselling | 0 |
| EEE | 3-2 | 23OE6T03 | Water Supply Systems | 3 |
| EEE | 3-2 | SEMINAR | Seminar | 0 |
| EEE | 4-1 | LIBRARY | Library | 0 |
| EEE | 4-1 | H/M | Honors/Minors | 0 |
| EEE | 4-1 | CRT | CRT | 0 |
| EEE | 4-1 | GATE | GATE Training | 0 |
| EEE | 4-1 | COUNSELLING | Counselling | 0 |
| IT | 2-1 | CLUB ACTIVITIES | Club Activities | 0 |
| IT | 2-1 | CRT | CRT | 0 |
| IT | 2-1 | MENTORING | Mentoring | 0 |
| IT | 2-2 | WNF | Winnify | 0 |
| IT | 2-2 | LIBRARY | Library | 0 |
| IT | 2-2 | SPORTS | Sports | 0 |
| IT | 2-2 | COUNSELLING | Counselling | 0 |
| IT | 2-2 | SEMINAR | Seminar | 0 |
| IT | 3-1 | CLUB ACTIVITIES | Club Activities | 0 |
| IT | 3-1 | H/M | Honors/Minors | 0 |
| IT | 3-1 | MENTORING | Mentoring | 0 |
| IT | 3-2 | LIBRARY | Library | 0 |
| IT | 3-2 | H/M | Honors/Minors | 0 |
| IT | 3-2 | SPORTS | Sports | 0 |
| IT | 3-2 | COUNSELLING | Counselling | 0 |
| IT | 3-2 | SEMINAR | Seminar | 0 |
| IT | 4-1 | CLUB ACTIVITIES | Club Activities | 0 |
| IT | 4-1 | H/M | Honors/Minors | 0 |
| IT | 4-1 | MENTORING | Mentoring | 0 |
| ME | 2-1 | LIBRARY | Library | 0 |
| ME | 2-1 | SPORTS | Sports | 0 |
| ME | 2-1 | SEMINAR | Seminar | 0 |
| ME | 2-2 | WNF | Winnify | 0 |
| ME | 2-2 | LIBRARY | Library | 0 |
| ME | 2-2 | SPORTS | Sports | 0 |
| ME | 2-2 | COUNSELLING | Counselling | 0 |
| ME | 2-2 | SEMINAR | Seminar | 0 |
| ME | 3-1 | LIBRARY | Library | 0 |
| ME | 3-1 | H/M | Honors/Minors | 0 |
| ME | 3-1 | SPORTS | Sports | 0 |
| ME | 3-1 | SEMINAR | Seminar | 0 |
| ME | 3-2 | LIBRARY | Library | 0 |
| ME | 3-2 | H/M | Honors/Minors | 0 |
| ME | 3-2 | SPORTS | Sports | 0 |
| ME | 3-2 | COUNSELLING | Counselling | 0 |
| ME | 3-2 | SEMINAR | Seminar | 0 |
| ME | 4-1 | LIBRARY | Library | 0 |
| ME | 4-1 | H/M | Honors/Minors | 0 |
| ME | 4-1 | SPORTS | Sports | 0 |

## 8. Subjects with a non-official code
Once sections 2 and 5 are done, the curriculum ones here become unused and can be retired. "Assignments" is semester assignments only; check timetable, attendance and marks before removing any.

| Code | Name | Credits | Assignments | Document ID |
|---|---|---|---|---|
| LIBRARY | Library | 0 | 33 | Xz3YsU1AbENphOx7u7ps |
| SEMINAR | Seminar | 0 | 31 | xuBVuX7zlmym3PTS7qF7 |
| COUNSELLING | Counselling | 0 | 30 | wAAFlIbo7s54vngdUNce |
| SPORTS | Sports | 0 | 28 | hLNx8dE0MU8q31Aqjikq |
| H/M | Honors/Minors | 0 | 26 | gzdyt7aANTBa5YSAmPbI |
| MENTORING | Mentoring | 0 | 12 | oJZycjx6oVOodCoNHE8R |
| WNF | Winnify | 0 | 9 | 9H3zk9jCJAWs2Yq5166d |
| CLUB ACTIVITIES | Club Activities | 0 | 6 | EGzr4DqSOnPzffXtcPkH |
| CRT | CRT | 0 | 6 | myTlPT5J7XECvjTEUE5U |
| SWM | Solid Waste Management (OE-IV) | 3 | 5 | cs_58fc5128497f247ce3f43b52 |
| COI | Constitution of India | 0 | 5 | cs_8c91cbd86c609beff2aeeb59 |
| PE | Prompt Engineering | 2 | 4 | cs_122b2581bbf4e60a0f47970c |
| CI | Constitution of India | 0 | 4 | cs_2f281b2960b5637febf11e86 |
| PDD | Product Design & Development | 3 | 3 | cs_2dc87e6f46710a3d9e195a51 |
| GATE | GATE Training | 0 | 3 | qBg63mkKVDqf4rT2Ck3o |
| HRPM | Human Resources & Project Management | 2 | 2 | cs_2464ada83a0ac2237937e133 |
| BDA | Big Data Analytics | 3 | 2 | cs_2c79f5fd64b27d181d3792d2 |
| QC | Quantum Computing | 3 | 2 | cs_70d5d9ab547f2add10223a7e |
| SADP | Software Architecture & Design Patterns (PE-IV) | 3 | 2 | cs_8723882438df5454dc36abb8 |
| HRPM | Human Resource & Project Management | 2 | 2 | cs_8d215d10022f248008e8e799 |
| EIA | Environmental Impact Assessment | 3 | 2 | cs_d1716fabc3326ed07f961ecd |
| PE LAB | Prompt Engineering Lab | 0 | 1 | 4QjIVKUuIrCu91qPSVs5 |
| OR | Operations Research | 2 | 1 | cs_00ef1c9260750e1ee72c5fc2 |
| POSE | Principles of Software Engineering | 3 | 1 | cs_0841674a4a549c548adacc47 |
| RAE | Railways and Airport Engineering | 3 | 1 | cs_14c15b8e62fa8fb9cec40331 |
| MS | Management Science | 2 | 1 | cs_195ab7cc9d42a74344838501 |
| DS-DIP-LAB | Digital Signal and Image Processing Lab | 2 | 1 | cs_1d31cf6e35e79ffda6d9e84d |
| IOT | Internet of Things | 3 | 1 | cs_2428c962b03f9b281be94685 |
| SM | Smart Manufacturing | 3 | 1 | cs_350b7f94ba05bf4db55c759f |
| SADP | Software Architecture & Design Patterns | 3 | 1 | cs_39c2340be7d97bc36f164313 |
| RL | Reinforcement Learning | 3 | 1 | cs_481727e9763693c34741be5c |
| PSE | Principles of Software Engineering | 3 | 1 | cs_5d4c1ebaa0fb872ec65b7810 |
| MECTR | Mechatronics | 3 | 1 | cs_6780afe5f073eec47c9e6c57 |
| OM | Operations Management | 2 | 1 | cs_6a148ee98406a242c245183f |
| AM | Agile Methodologies | 3 | 1 | cs_72254e5de6f85517f8624e02 |
| DL | Deep Learning | 3 | 1 | cs_7245623c422cd3465c4c3d97 |
| VLSI | Low Power VLSI Design | 3 | 1 | cs_7587e7b54ecb651512e3d9ed |
| CMC | Cellular & Mobile Communications | 3 | 1 | cs_7ddb4970c8cf8f0e210d3d1b |
| DL | Deep Learning | 3 | 1 | cs_7e0a6441cffb5446f62831ed |
| ACM | Advance Construction Management | 2 | 1 | cs_85cc94abc6799338489cfa4a |
| SEC | Revit Architecture | 2 | 1 | cs_8972b5d34ef23a41b732134e |
| GTE-II | Geotechnical Engineering-II | 3 | 1 | cs_8b59fa633b7f66cfb55df223 |
| PSOC | Power System Operation and Control | 3 | 1 | cs_982fd072418439fcd2c593c1 |
| PE | Prompt Engineering / SWAYAM Plus - Certificate program in Prompt Engineering and ChatGPT | 2 | 1 | cs_a99cbc34ca8c339c5f8b1eb2 |
| EDS | Electrical Distribution System | 3 | 1 | cs_aa65d1c19c39c8d33d4adb01 |
| OS | Principles of Operating Systems | 3 | 1 | cs_b59e93ba2f8f2678b30a1834 |
| IOT | Internet of Things | 3 | 1 | cs_b91507a42368c1e03ba31e09 |
| PSS-LAB | Power Systems Simulation Lab | 2 | 1 | cs_c2cf73b6a3584dfe873e5def |
| SE | Principles of Software Engineering | 3 | 1 | cs_c2d58789a759074171283593 |
| DV | Data Visualization | 3 | 1 | cs_ccaf210c00c59e71c0f3254a |
| EACM | Energy Management & Auditing | 2 | 1 | cs_d62202f36f0f4ee1a174c9d0 |
| CAD/CAM-LAB | CAD/CAM Lab | 1 | 1 | cs_d65410ccfb01088453aa2531 |
| OE-4 | Open Elective-IV | 3 | 1 | cs_d82ce3e4e7e05767f5435507 |
| CAD/CAM | CAD/CAM | 2 | 1 | cs_dd783138c1f0884d01fef904 |
| DL | Deep Learning | 3 | 1 | cs_e85433f65976b297ebadc452 |
| EV | Electric Vehicles | 3 | 1 | cs_eb79fbc46f8b8deb88039c28 |
| DEVOPS | DevOps | 3 | 1 | cs_eddde6e7432a5a2c4830f2a9 |
| DIP | Digital Image Processing | 3 | 1 | cs_ee8b7b069461cada83972e69 |
| MECH-LAB | Mechatronics Lab | 2 | 1 | cs_f31a45c718baa091da185d2a |
| OE-3 | Open Elective-III | 3 | 1 | cs_f4d781aa0df761de489a95bd |
| RPA | Robotic Process Automation | 3 | 1 | cs_f718d58fe5a927c6ae475cb5 |
| FRENCH LANGUAGE | French Language | 0 | 1 | wPGsWevkT2bU9BSrrWqH |
| SPM | Software Project Management (PE) | 3 | 0 | NBDn2QmCQDukouhndBDC |
| NLP | Natural Language Processing (PE) | 3 | 0 | Y4GyKZQrUra7fRZbTWGY |
| 23IT3P01__MERGED_cs_314 | Object Oriented Programming through Java Lab (merged cs_314 into cs_16d18e3b787e84ccf39074ac) | 1.5 | 0 | cs_3142786ab494c235e367a7c0 |
| 23HS3T01__MERGED_cs_51e | Universal Human Values II (merged cs_51e into cs_e691749deb0458f0db58e0ab) | 3 | 0 | cs_51e4f6b780ec3317bf568df2 |
| 23HS3A01__MERGED_cs_92d | Environmental Science (merged cs_92d into cs_5fddbdfa6a61052b1153eb40) | 0 | 0 | cs_92d0f44978ffda4c9a456bf2 |
| 23HS3A01__MERGED_cs_9e5 | Environmental Science (merged cs_9e5 into cs_5fddbdfa6a61052b1153eb40) | 0 | 0 | cs_9e570b276b2e73acd8af638e |
| 23CS3P02__MERGED_cs_a8d | Python Programming (merged cs_a8d into cs_deb7b8603de5d3fdf6cd78aa) | 2 | 0 | cs_a8d78ff5ddc4aaae54e6eaa0 |
| 23IT3T01__MERGED_cs_a99 | Object Oriented Programming through Java (merged cs_a99 into cs_898e88e3b8dee943e34107fb) | 3 | 0 | cs_a997053d1b1db7fc871f3369 |
| 23IT5T02__MERGED_cs_acd | Automata Theory and Compiler Design (merged cs_acd into cs_de317305ea1cac93a4cb6501) | 3 | 0 | cs_acd2b82d6618bcc06d45eb15 |
| 23CS3P02__MERGED_cs_c02 | Python Programming (merged cs_c02 into cs_deb7b8603de5d3fdf6cd78aa) | 2 | 0 | cs_c027d60c4965dc2579c18140 |
| 23IT3T02__MERGED_cs_e1d | Digital Logic & Computer Organization (merged cs_e1d into cs_e50709117dd8ad47b4d3da89) | 3 | 0 | cs_e1d001ad29c4f4a094792eec |
| 23HS3T01__MERGED_cs_e45 | Universal Human Values II (merged cs_e45 into cs_e691749deb0458f0db58e0ab) | 3 | 0 | cs_e45fe5be88ab15f8213d46ec |
| 23CS3P01__MERGED_lzdbsM | Data Base Management Systems Lab (merged lzdbsM into cs_6fc1828635e9a78d7106f821) | 1.5 | 0 | lzdbsM9Kzw8TuQPUqehy |
| ENG LAB | ENGLISH FOR TECHNICAL COMMUNICATION AND MOODLE LAB | 1.5 | 0 | sub_tIzZ2SwRAfrxLnC2Dpsj_ENG_LAB |

## 9. EEE department name is stale on some assignments
EEE is one department (`tDMcgm5PlMDgqDOuhSab`). Its 2-1, 3-1 and 4-1 assignments still carry the old name "Electronics and Electrical Engineering"; the others say "Electrical and Electronics Engineering". Nothing to merge, only the name on those rows to refresh.

## Order of work
1. Confirm the flagged names in section 3 and the pairs in section 5.
2. Create the missing codes (1).
3. Merge duplicates (2) and move assignments (5), including their timetable slots, teaching assignments, attendance and marks.
4. Fix names (3) through the Rename flow, and credits (4) through subject edit.
5. Assign what is still missing (6); review the extras (7).
6. Retire unused non-official subjects (8).
7. Refresh the stale EEE department name (9).
