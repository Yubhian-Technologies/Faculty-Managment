import { admissionTypeOf } from "./admissionType";
import { CASTE_OPTIONS } from "@/lib/import/fieldConstraints";
import type { StudentRecord } from "@/types";

// The student roster's fields, in the exact order and wording of the CSV
// import template - one definition shared by everything that presents them:
// the importer's column list, the Office students page's detail view, and its
// Add/Edit forms.
//
// Kept in one place because those four had no way to stay in step otherwise:
// the importer used to collect every column while the Add form asked for
// only a handful of them, so a manually-added student silently carried less
// than an imported one. Adding a column here now flows to every surface at
// once - though Course/Department/Academic Year/Core Department are picked
// via other means in the bulk-import template specifically (see that page's
// own PICKER_KEYS/ALWAYS_SKIPPED_IN_TEMPLATE), never typed per row.
//
// `sample` is a per-column RULE/INSTRUCTION string (e.g. "Required; full
// student name", "Optional: Male / Female / Other") - not literal example
// data - matching src/lib/faculty/csvColumns.ts's IMPORT_COLUMNS convention.
// It becomes the Template sheet's row 2 in the downloaded workbook. Literal
// example values live separately in ROSTER_SAMPLE_ROWS below, for the
// workbook's "Sample Data" sheet.

export type RosterFieldKind = "text" | "date" | "number" | "yesno" | "select";

export interface RosterField {
  /** Key on StudentRecord. */
  key: string;
  /** Exact CSV header - also the form label and detail-view caption. */
  label: string;
  kind: RosterFieldKind;
  /** For kind "select". */
  options?: string[];
  /** Alternate CSV headers accepted on import. */
  aliases?: string[];
  /** Sample cell in the downloaded template. */
  sample?: string;
  /** Required by the importer (and by the Add form). */
  required?: boolean;
  /**
   * The identity fields - shown first, before the rest of the admission
   * detail. These are what a roster row is recognised by.
   */
  primary?: boolean;
  /** Placeholder for the Add/Edit form input. */
  placeholder?: string;
  /** Short explanation shown under the field's label in the Add/Edit forms (and student self-edit). */
  help?: string;
  /**
   * Kept out of the students list's columns while still belonging to the
   * identity block of the form and detail view - for a field that's only
   * ever set for a small subset of students, so most rows would show a
   * near-empty column.
   */
  hideInList?: boolean;
  /**
   * Shown as a students-list column WITHOUT joining the identity block of the
   * form and detail view. `primary` would do both, which would move the field
   * out of its detail group; this keeps it exactly where it is on those
   * surfaces and only adds the column.
   */
  showInList?: boolean;
}

export const ROSTER_FIELDS: RosterField[] = [
  // Regd. No leads - it's what a physical roster/attendance sheet is
  // organised by. OPTIONAL: the Office often enrols students before Regd. Nos exist and sets them later (matched
  // by Student Mobile No). When given it is unique across the whole college (like a faculty member's employee id)
  // - see lib/students/rollNumberUniqueness.ts. A login needs one.
  { key: "rollNumber", label: "Regd. No", kind: "text", sample: "Optional; the student's unique Regd. No - must not be used by any other student. Leave blank if not issued yet (needed before a login can be created)", primary: true, aliases: ["Roll No", "Roll Number", "Roll.No", "Reg No", "Regd No", "Regno", "Register No", "Register Number", "Registration No", "Registration Number"], placeholder: "24A91A0501" },
  { key: "name", label: "Name (as per SSC)", kind: "text", sample: "Required; full name exactly as on SSC (10th) certificate", required: true, primary: true, aliases: ["Name", "Student Name", "Full Name"], placeholder: "P. Sai Kumar" },
  { key: "studentType", label: "Student Type", kind: "select", sample: "Optional: Regular / Lateral - defaults to Regular when left blank", primary: true, options: ["Regular", "Lateral"] },
  // Course/Department/Academic Year are always primary identity fields (the
  // Add/Edit form and detail view always show them, and every student is
  // scoped/queried by department+year) but are picked ONCE, via a dropdown,
  // for the whole file in the College Office's bulk-import template rather
  // than typed per row - see that page's own PICKER_KEYS/ALWAYS_SKIPPED_IN_TEMPLATE.
  { key: "course", label: "Course", kind: "text", sample: "Required; the programme (e.g. Bachelor of Technology) or its short Code - must be a course the row's Department actually offers", required: true, primary: true, aliases: ["Programme", "Program"], placeholder: "B.Tech" },
  { key: "department", label: "Department", kind: "select", sample: "Required; full AICTE department name (e.g. \"Computer Science and Engineering\", not \"CSE\") or the short Code, as added on your college", required: true, primary: true, aliases: ["Dept", "Department Code", "Branch"] },
  // Core Department is likewise never a per-row template column - it's
  // picked once, the same way as Department, via that same Step 1 picker
  // (college-office/students/import/page.tsx's STEP1_FIELDS), or set
  // per-student via the Add/Edit form.
  { key: "secondaryDepartment", label: "Core Department", hideInList: true, kind: "select", sample: "Optional; same name/Code rules as Department - only for a 1st-year pre-registered to a core branch while enrolled under a shared/Basic Science department", primary: true,
    aliases: ["Secondary Department", "Secondary Dept", "Core Branch"] },
  { key: "year", label: "Current year of Study", kind: "select", sample: "Required; the current year of study (1-4)", required: true, primary: true, aliases: ["Year", "Academic Year"] },

  { key: "admissionNo", label: "Admission No", kind: "text", sample: "Optional; text", aliases: ["Admission Number"] },
  { key: "hallTicketNo", label: "Hall Ticket No", kind: "text", sample: "Optional; text", aliases: ["Hallticket Number", "Hall Ticket Number", "Hallticket No"] },
  { key: "mobileNo", label: "Student Mobile No", kind: "text", sample: "Required; 10-digit mobile starting 6-9 - must be different for every student in every college (it is how Regd. Nos are matched to students later)", required: true, showInList: true, aliases: ["Mobile No", "Mobile Number", "Student Mobile"], placeholder: "9876543210" },
  { key: "dateOfAdmission", label: "Date of Admission (YYYY-MM-DD)", kind: "date", sample: "Optional; YYYY-MM-DD" },
  { key: "dateOfJoining", label: "Date of Joining (YYYY-MM-DD)", kind: "date", sample: "Optional; YYYY-MM-DD - the day the student joined classes; attendance (classes conducted and attended) is counted from this date. Blank = counted from the start", aliases: ["Joining Date", "DOJ"] },
  { key: "admissionType", label: "Admission Type", kind: "text", sample: "Optional; e.g. Spot Admission, Management, Convenor", placeholder: "Spot Admission" },
  { key: "seatType", label: "Seat Type", kind: "text", sample: "Optional; text" },
  { key: "entranceType", label: "Entrance Type", kind: "text", sample: "Optional; e.g. EAMCET, ECET, JEE", placeholder: "EAMCET" },
  { key: "entranceRank", label: "Entrance Rank", kind: "text", sample: "Optional; text/number", aliases: ["Rank"] },
  { key: "jeeRank", label: "JEE Rank", kind: "text", sample: "Optional; text/number" },
  { key: "jeePercentage", label: "JEE %", kind: "text", sample: "Optional; number, e.g. 95.5" },
  { key: "scholarship", label: "Scholarship (Yes/No)", kind: "yesno", sample: "Optional: Yes / No" },
  { key: "gender", label: "Gender", kind: "select", sample: "Optional: Male / Female / Other", options: ["Male", "Female", "Other"] },
  { key: "dateOfBirth", label: "Date of Birth (YYYY-MM-DD)", kind: "date", sample: "Optional; YYYY-MM-DD", aliases: ["DOB", "Date of Birth"] },
  { key: "bloodGroup", label: "Blood Group", kind: "text", sample: "Optional: A+ / A- / B+ / B- / AB+ / AB- / O+ / O-", placeholder: "O+" },
  { key: "caste", label: "Caste", kind: "select", sample: `Optional: ${CASTE_OPTIONS.join(" / ")}`, options: [...CASTE_OPTIONS], aliases: ["Category"] },
  { key: "subCaste", label: "Sub Caste", kind: "text", sample: "Optional; text" },
  { key: "religion", label: "Religion", kind: "text", sample: "Optional; e.g. Hindu, Muslim, Christian, Sikh, Jain, Parsi, Buddhist, Other" },
  { key: "nationality", label: "Nationality", kind: "text", sample: "Optional; text", placeholder: "Indian" },
  { key: "motherTongue", label: "Mother Tongue", kind: "text", sample: "Optional; text" },
  // Father/Mother are the default parent contacts; Guardian Name/Contact is
  // only for the (less common) case where someone else altogether holds
  // that role - "if any", left blank otherwise.
  { key: "fatherName", label: "Father Name", kind: "text", sample: "Optional; text", aliases: ["Father's Name"] },
  { key: "fatherContactNo", label: "Father Contact Number", kind: "text", sample: "Optional; phone/text", aliases: ["Father Phone", "Father Mobile", "Father Mobile No", "Father Contact"], placeholder: "9876543210" },
  { key: "fatherOccupation", label: "Father Occupation", kind: "text", sample: "Optional; text" },
  { key: "motherName", label: "Mother Name", kind: "text", sample: "Optional; text", aliases: ["Mother's Name"] },
  { key: "motherContactNo", label: "Mother Contact Number", kind: "text", sample: "Optional; phone/text", aliases: ["Mother Phone", "Mother Mobile", "Mother Mobile No", "Mother Contact"], placeholder: "9876543211" },
  { key: "motherOccupation", label: "Mother Occupation", kind: "text", sample: "Optional; text" },
  // "Annucal Income" is the spelling on the college's own admission sheet.
  { key: "annualIncome", label: "Annual Income", kind: "text", sample: "Optional; text/number", aliases: ["Annucal Income", "Family Annual Income", "Parent Annual Income"] },
  { key: "guardianName", label: "Guardian Name (if any)", kind: "text", sample: "Optional; only when someone other than a parent is this student's guardian", aliases: ["Guardian"] },
  { key: "guardianContact", label: "Guardian Contact Number", kind: "text", sample: "Optional; phone/text", aliases: ["Guardian Contact", "Parent Contact", "Guardian Phone", "Parent Phone"], placeholder: "9876543212" },
  { key: "landLineNo", label: "Land Line No", kind: "text", sample: "Optional; text" },
  { key: "email", label: "Email", kind: "text", sample: "Optional; must contain @", aliases: ["Email ID"], placeholder: "student@example.com" },
  { key: "aadharNo", label: "Aadhar Card No.", kind: "text", sample: "Optional; text", aliases: ["Aadhar No", "Adhar Card No", "Adhar No", "Aadhaar Card No", "Aadhaar No"] },
  { key: "rationCardNo", label: "Ration Card No", kind: "text", sample: "Optional; text" },
  { key: "bankAccountNo", label: "Student Bank A/C No.", kind: "text", sample: "Optional; text", aliases: ["Bank A/C No", "Bank Account No"] },
  { key: "bankName", label: "Bank Name", kind: "text", sample: "Optional; text" },
  { key: "ifscCode", label: "IFSC Code", kind: "text", sample: "Optional; text", placeholder: "SBIN0001234" },
  { key: "lastAttendedInstitution", label: "Last Attended Institution", kind: "text", sample: "Optional; text" },
  { key: "distanceFromResidenceKm", label: "Distance From Res. To College (km)", kind: "number", sample: "Optional; number", aliases: ["Distance From Residence"] },
  { key: "hosteller", label: "Hosteller (Yes/No)", kind: "yesno", sample: "Optional: Yes / No" },
  { key: "physicallyHandicapped", label: "Physically Handicapped (Yes/No)", kind: "yesno", sample: "Optional: Yes / No", aliases: ["PHC", "PH"] },
  { key: "handicappedType", label: "If Yes (Handicapped) - H/V/O", kind: "select", sample: "Optional (only if Physically Handicapped is Yes): H (Hearing) / V (Visual) / O (Other)", options: ["H", "V", "O"] },
  { key: "identificationMarks", label: "Identification Marks", kind: "text", sample: "Optional; text" },
  { key: "temporaryAddress", label: "Temporary Address", kind: "text", sample: "Optional; full postal address", aliases: ["Correspondence Address", "Present Address"] },
  { key: "permanentAddressSameAsTemporary", label: "Permanent Address Same as Temporary (Yes/No)", kind: "yesno", sample: "Optional: Yes / No" },
  { key: "permanentAddress", label: "Permanent Address", kind: "text", sample: "Optional (only if Permanent Address Same as Temporary is No): full postal address" },
  { key: "state", label: "State", kind: "text", sample: "Optional; text", placeholder: "Andhra Pradesh" },
  { key: "district", label: "District", kind: "text", sample: "Optional; text" },
  { key: "studiedOutsideAP", label: "Studied Outside Andhra Pradesh? (Yes/No)", kind: "yesno", sample: "Optional: Yes / No - Yes when any part of the student's education (e.g. schooling, Intermediate or Diploma) lasted at least one year outside Andhra Pradesh",
    help: "Select Yes if any part of the student's education lasted at least one year outside Andhra Pradesh (for example schooling, Intermediate or Diploma)." },
  { key: "studiedOutsideAPDetails", label: "If Yes - Studied Outside AP, Details", kind: "text", sample: "Optional (only if Studied Outside Andhra Pradesh is Yes): where/which years" },
  { key: "familyIdLinkedOtherState", label: "Any Family ID Linked to Another State? (Yes/No)", kind: "yesno", sample: "Optional: Yes / No - Yes when any family ID (e.g. Aadhaar, PAN, ration card or another identity document) is linked to another state",
    help: "Select Yes if any family ID is linked to another state - for example Aadhaar, PAN, ration card or another identity document." },
  { key: "familyIdLinkedOtherStateDetails", label: "If Yes - Family ID Linked to Another State, Details", kind: "text", sample: "Optional (only if Family ID Linked to Another State is Yes): which state/ID" },
  { key: "parentsWorkingOutside", label: "Parents Working in Other States/Country? (Yes/No)", kind: "yesno", sample: "Optional: Yes / No" },
  { key: "parentsWorkingOutsideDetails", label: "If Yes - Enter Details (Place of Work, State/Country)", kind: "text", sample: "Optional (only if Parents Working in Other States/Country is Yes): place of work, state/country" },
  // Previous education, as the college's admission sheet records it - one
  // block per qualification, every field free text exactly as typed there.
  { key: "sscHallTicketNo", label: "SSC Hall Ticket No", kind: "text", sample: "Optional; text" },
  { key: "sscBoard", label: "SSC Board", kind: "text", sample: "Optional; text" },
  { key: "sscYearOfPass", label: "SSC Year Of Pass", kind: "text", sample: "Optional; text", aliases: ["SSC Year Of Passing"] },
  { key: "sscMarks", label: "SSC Marks", kind: "text", sample: "Optional; text" },
  { key: "sscPercentage", label: "SSC %", kind: "text", sample: "Optional; text", aliases: ["SSC Percentage"] },
  { key: "sscInstitution", label: "SSC Institution", kind: "text", sample: "Optional; text", aliases: ["SSC College", "SSC School"] },
  { key: "sscGradePoints", label: "SSC Grade Points", kind: "text", sample: "Optional; text", aliases: ["SSC GPA", "SSC CGPA"] },
  { key: "interHallTicketNo", label: "Inter Hall Ticket No", kind: "text", sample: "Optional; text" },
  { key: "interBoard", label: "Inter Board", kind: "text", sample: "Optional; text" },
  { key: "interYearOfPass", label: "Inter Year Of Pass", kind: "text", sample: "Optional; text", aliases: ["Inter Year Of Passing"] },
  { key: "interMarks", label: "Inter Marks", kind: "text", sample: "Optional; text" },
  { key: "interPercentage", label: "Inter %", kind: "text", sample: "Optional; text", aliases: ["Inter Percentage"] },
  { key: "interInstitution", label: "Inter Institution", kind: "text", sample: "Optional; text", aliases: ["Inter College", "Inter School"] },
  { key: "interGradePoints", label: "Inter Grade Points", kind: "text", sample: "Optional; text", aliases: ["Inter GPA", "Inter CGPA"] },
  { key: "diplomaHallTicketNo", label: "Diploma Hall Ticket No", kind: "text", sample: "Optional; text" },
  { key: "diplomaBoard", label: "Diploma Board", kind: "text", sample: "Optional; text" },
  { key: "diplomaYearOfPass", label: "Diploma Year Of Pass", kind: "text", sample: "Optional; text", aliases: ["Diploma Year Of Passing"] },
  { key: "diplomaMarks", label: "Diploma Marks", kind: "text", sample: "Optional; text" },
  { key: "diplomaPercentage", label: "Diploma %", kind: "text", sample: "Optional; text", aliases: ["Diploma Percentage"] },
  { key: "diplomaInstitution", label: "Diploma Institution", kind: "text", sample: "Optional; text", aliases: ["Diploma College", "Diploma School"] },
  { key: "degreeHallTicketNo", label: "Degree Hall Ticket No", kind: "text", sample: "Optional; text" },
  { key: "degreeBoard", label: "Degree Board", kind: "text", sample: "Optional; text" },
  { key: "degreeYearOfPass", label: "Degree Year Of Pass", kind: "text", sample: "Optional; text", aliases: ["Degree Year Of Passing"] },
  { key: "degreeMarks", label: "Degree Marks", kind: "text", sample: "Optional; text" },
  { key: "degreePercentage", label: "Degree %", kind: "text", sample: "Optional; text", aliases: ["Degree Percentage"] },
  { key: "degreeInstitution", label: "Degree Institution", kind: "text", sample: "Optional; text", aliases: ["Degree College", "Degree School"] },
  { key: "remarks", label: "Remarks", kind: "text", sample: "Optional; text" },
];

/** The previous-education fields above - plain text, stored as typed. */
export const PREVIOUS_EDUCATION_KEYS = [
  "sscHallTicketNo", "sscBoard", "sscYearOfPass", "sscMarks", "sscPercentage", "sscInstitution", "sscGradePoints", "interHallTicketNo", "interBoard", "interYearOfPass", "interMarks", "interPercentage", "interInstitution", "interGradePoints", "diplomaHallTicketNo", "diplomaBoard", "diplomaYearOfPass", "diplomaMarks", "diplomaPercentage", "diplomaInstitution", "degreeHallTicketNo", "degreeBoard", "degreeYearOfPass", "degreeMarks", "degreePercentage", "degreeInstitution",
] as const;

/** Every roster field added for the college's admission sheet that is plain
 *  text with no rule of its own - see importRow.ts's buildStudentDoc. */
export const ADMISSION_SHEET_TEXT_KEYS = ["seatType", "fatherOccupation", "motherOccupation", "annualIncome", ...PREVIOUS_EDUCATION_KEYS] as const;

// Five filled-in rows for the template workbook's second ("Sample Data")
// sheet - what a correctly-completed row looks like for every column, which
// the Template sheet's instruction row (built from each field's `sample`
// above) can only describe. Keyed by field key rather than written as a
// positional array so adding or reordering a column can't silently shift the
// data under the wrong headers - same rationale as Faculty's own
// IMPORT_SAMPLE_ROWS (src/lib/faculty/csvColumns.ts).
export const ROSTER_SAMPLE_ROWS: Record<string, string>[] = [
  {
    rollNumber: "22A91A0501", name: "P. Sai Kumar", studentType: "Regular", course: "Bachelor of Technology", department: "Computer Science and Engineering",
    secondaryDepartment: "", year: "2",
    admissionNo: "ADM2022001", hallTicketNo: "1234567890", dateOfAdmission: "2022-06-01",
    admissionType: "Convenor", entranceType: "EAMCET", entranceRank: "4521", jeeRank: "", jeePercentage: "",
    scholarship: "No", gender: "Male", dateOfBirth: "2004-08-12", bloodGroup: "O+",
    caste: "OC", subCaste: "", religion: "Hindu", nationality: "Indian", motherTongue: "Telugu",
    fatherName: "P. Ramesh Kumar", fatherContactNo: "9876543210", motherName: "P. Lakshmi", motherContactNo: "9876543220",
    guardianName: "", guardianContact: "",
    mobileNo: "9876543211", landLineNo: "",
    email: "saikumar@gmail.com", aadharNo: "123456789012", rationCardNo: "", bankAccountNo: "62345671234",
    bankName: "State Bank of India", ifscCode: "SBIN0001234",
    lastAttendedInstitution: "Sri Chaitanya Junior College", distanceFromResidenceKm: "12",
    hosteller: "No", physicallyHandicapped: "No", handicappedType: "", identificationMarks: "Mole on left cheek",
    temporaryAddress: "12-3-45, Gandhi Nagar, Vijayawada, Andhra Pradesh", permanentAddressSameAsTemporary: "Yes", permanentAddress: "",
    state: "Andhra Pradesh", district: "Krishna",
    studiedOutsideAP: "No", studiedOutsideAPDetails: "", familyIdLinkedOtherState: "No", familyIdLinkedOtherStateDetails: "", parentsWorkingOutside: "No", parentsWorkingOutsideDetails: "",
    remarks: "",
  },
  {
    rollNumber: "26A91A0114", name: "K. Divya Sree", studentType: "Regular", course: "Bachelor of Technology", department: "Information Technology",
    secondaryDepartment: "", year: "1",
    admissionNo: "ADM2026014", hallTicketNo: "2345678901", dateOfAdmission: "2026-06-01",
    admissionType: "Management", entranceType: "JEE", entranceRank: "", jeeRank: "18452", jeePercentage: "95.5",
    scholarship: "Yes", gender: "Female", dateOfBirth: "2008-01-30", bloodGroup: "B+",
    caste: "BC-B", subCaste: "Yadava", religion: "Hindu", nationality: "Indian", motherTongue: "Telugu",
    fatherName: "K. Srinivasa Rao", fatherContactNo: "9876543212", motherName: "K. Padmavathi", motherContactNo: "9876543222",
    guardianName: "", guardianContact: "",
    mobileNo: "9876543213", landLineNo: "08832451234",
    email: "divyasree.k@gmail.com", aadharNo: "234567890123", rationCardNo: "RC1234567", bankAccountNo: "62345672345",
    bankName: "Andhra Bank", ifscCode: "ANDB0001234",
    lastAttendedInstitution: "Narayana Junior College", distanceFromResidenceKm: "5.5",
    hosteller: "Yes", physicallyHandicapped: "No", handicappedType: "", identificationMarks: "",
    temporaryAddress: "Room 214, Ladies Hostel, College Campus", permanentAddressSameAsTemporary: "No", permanentAddress: "8-1-23, Ashok Nagar, Hyderabad, Telangana",
    state: "Telangana", district: "Hyderabad",
    studiedOutsideAP: "Yes", studiedOutsideAPDetails: "Intermediate (11th-12th) in Hyderabad, Telangana", familyIdLinkedOtherState: "Yes", familyIdLinkedOtherStateDetails: "Family Ration Card registered in Telangana", parentsWorkingOutside: "Yes", parentsWorkingOutsideDetails: "Father - Dubai, UAE",
    remarks: "Hostel room 214",
  },
  {
    rollNumber: "26A91A0417", name: "M. Rahul Varma", studentType: "Regular", course: "Bachelor of Technology", department: "Basic Science",
    secondaryDepartment: "Electronics and Communication Engineering", year: "1",
    admissionNo: "ADM2026028", hallTicketNo: "3456789012", dateOfAdmission: "2026-06-01",
    admissionType: "Spot Admission", entranceType: "ECET", entranceRank: "902", jeeRank: "", jeePercentage: "",
    scholarship: "No", gender: "Male", dateOfBirth: "2008-03-19", bloodGroup: "A+",
    caste: "EBC", subCaste: "", religion: "Muslim", nationality: "Indian", motherTongue: "Urdu",
    fatherName: "M. Abdul Varma", fatherContactNo: "9876543214", motherName: "", motherContactNo: "",
    guardianName: "M. Naseer (Uncle)", guardianContact: "9876543215",
    mobileNo: "", landLineNo: "",
    email: "", aadharNo: "", rationCardNo: "", bankAccountNo: "",
    bankName: "", ifscCode: "",
    lastAttendedInstitution: "", distanceFromResidenceKm: "",
    hosteller: "No", physicallyHandicapped: "No", handicappedType: "", identificationMarks: "",
    temporaryAddress: "", permanentAddressSameAsTemporary: "", permanentAddress: "",
    state: "", district: "",
    studiedOutsideAP: "", studiedOutsideAPDetails: "", familyIdLinkedOtherState: "", familyIdLinkedOtherStateDetails: "", parentsWorkingOutside: "", parentsWorkingOutsideDetails: "",
    remarks: "",
  },
  {
    rollNumber: "24A91A0442", name: "S. Anjali", studentType: "Lateral", course: "Bachelor of Technology", department: "Electronics and Communication Engineering",
    secondaryDepartment: "", year: "3",
    admissionNo: "ADM2024037", hallTicketNo: "4567890123", dateOfAdmission: "2024-06-03",
    admissionType: "Convenor", entranceType: "EAMCET", entranceRank: "11023", jeeRank: "", jeePercentage: "",
    scholarship: "Yes", gender: "Female", dateOfBirth: "2006-11-05", bloodGroup: "AB+",
    caste: "SC", subCaste: "Mala", religion: "Christian", nationality: "Indian", motherTongue: "Telugu",
    fatherName: "S. David", fatherContactNo: "9876543216", motherName: "S. Mary", motherContactNo: "9876543226",
    guardianName: "", guardianContact: "",
    mobileNo: "9876543217", landLineNo: "",
    email: "anjali.s@gmail.com", aadharNo: "456789012345", rationCardNo: "", bankAccountNo: "62345674567",
    bankName: "Union Bank of India", ifscCode: "UBIN0812345",
    lastAttendedInstitution: "Sri Gayatri Junior College", distanceFromResidenceKm: "20",
    hosteller: "Yes", physicallyHandicapped: "Yes", handicappedType: "H", identificationMarks: "",
    temporaryAddress: "", permanentAddressSameAsTemporary: "", permanentAddress: "",
    state: "", district: "",
    studiedOutsideAP: "", studiedOutsideAPDetails: "", familyIdLinkedOtherState: "", familyIdLinkedOtherStateDetails: "", parentsWorkingOutside: "", parentsWorkingOutsideDetails: "",
    remarks: "Needs front-row seating",
  },
  {
    rollNumber: "23A91A0318", name: "T. Bhargav", studentType: "Regular", course: "Bachelor of Technology", department: "Mechanical Engineering",
    secondaryDepartment: "", year: "4",
    admissionNo: "ADM2023052", hallTicketNo: "5678901234", dateOfAdmission: "2023-06-05",
    admissionType: "Convenor", entranceType: "EAMCET", entranceRank: "7788", jeeRank: "", jeePercentage: "",
    scholarship: "No", gender: "Male", dateOfBirth: "2005-05-27", bloodGroup: "O-",
    caste: "ST", subCaste: "Koya", religion: "Hindu", nationality: "Indian", motherTongue: "Telugu",
    fatherName: "T. Venkatesh", fatherContactNo: "9876543218", motherName: "T. Saraswathi", motherContactNo: "9876543228",
    guardianName: "", guardianContact: "",
    mobileNo: "9876543219", landLineNo: "",
    email: "bhargav.t@gmail.com", aadharNo: "567890123456", rationCardNo: "RC7654321", bankAccountNo: "62345675678",
    bankName: "Canara Bank", ifscCode: "CNRB0001234",
    lastAttendedInstitution: "Vignan Junior College", distanceFromResidenceKm: "8",
    hosteller: "No", physicallyHandicapped: "No", handicappedType: "", identificationMarks: "",
    temporaryAddress: "", permanentAddressSameAsTemporary: "", permanentAddress: "",
    state: "", district: "",
    studiedOutsideAP: "", studiedOutsideAPDetails: "", familyIdLinkedOtherState: "", familyIdLinkedOtherStateDetails: "", parentsWorkingOutside: "", parentsWorkingOutsideDetails: "",
    remarks: "",
  },
];

/** The identity fields, in template order - shown before everything else. */
export const PRIMARY_ROSTER_FIELDS = ROSTER_FIELDS.filter((f) => f.primary);

/**
 * The columns the students list shows: the identity fields, plus any field
 * explicitly marked showInList. Filtered from ROSTER_FIELDS rather than from
 * PRIMARY_ROSTER_FIELDS so the columns stay in template order.
 */
export const LIST_ROSTER_FIELDS = ROSTER_FIELDS.filter(
  (f) => (f.primary && !f.hideInList) || f.showInList
);

/** Everything after the identity block, in template order. */
export const DETAIL_ROSTER_FIELDS = ROSTER_FIELDS.filter((f) => !f.primary);

/**
 * The named sections DETAIL_ROSTER_FIELDS is grouped into for display - one
 * definition shared by the read-only profile (StudentDetailsPage) and the
 * Add/Edit form (RosterFormFields), so both surfaces put the same field in
 * the same section in the same order instead of carrying two groupings that
 * could drift apart. Every DETAIL_ROSTER_FIELDS key appears in exactly one
 * group here.
 */
export const ROSTER_DETAIL_GROUPS: { title: string; keys: string[] }[] = [
  {
    title: "Academic Details",
    keys: ["admissionNo", "hallTicketNo", "dateOfAdmission", "dateOfJoining", "admissionType", "seatType", "entranceType", "entranceRank", "jeeRank", "jeePercentage", "scholarship", "lastAttendedInstitution"],
  },
  {
    title: "Personal Details",
    keys: ["gender", "dateOfBirth", "bloodGroup", "caste", "subCaste", "religion", "nationality", "motherTongue", "hosteller", "physicallyHandicapped", "handicappedType", "identificationMarks"],
  },
  {
    title: "Contact & Address",
    keys: ["mobileNo", "landLineNo", "email", "distanceFromResidenceKm", "temporaryAddress", "permanentAddressSameAsTemporary", "permanentAddress", "state", "district"],
  },
  {
    title: "Family & Guardian",
    keys: ["fatherName", "fatherContactNo", "fatherOccupation", "motherName", "motherContactNo", "motherOccupation", "annualIncome", "guardianName", "guardianContact"],
  },
  {
    title: "Bank & Documents",
    keys: ["aadharNo", "rationCardNo", "bankAccountNo", "bankName", "ifscCode"],
  },
  {
    title: "Previous Education",
    keys: [...PREVIOUS_EDUCATION_KEYS],
  },
  {
    title: "Additional Information",
    keys: ["studiedOutsideAP", "studiedOutsideAPDetails", "familyIdLinkedOtherState", "familyIdLinkedOtherStateDetails", "parentsWorkingOutside", "parentsWorkingOutsideDetails", "remarks"],
  },
];

/** Fields the Add/Edit forms collect - every stored roster field, template order. */
export const EDITABLE_ROSTER_FIELDS = ROSTER_FIELDS;

/**
 * The roster keys a student's *details* live under - everything the forms
 * collect except the three the students API resolves itself (name, and the
 * department/year that decide ownership and scope). Template order.
 */
export const ROSTER_DETAIL_KEYS = EDITABLE_ROSTER_FIELDS
  .filter((f) => !["name", "department", "year"].includes(f.key))
  .map((f) => f.key);

const ROSTER_FIELD_BY_KEY = new Map(ROSTER_FIELDS.map((f) => [f.key, f]));

/**
 * Server-side counterpart of rosterFormToPayload: takes a request body and
 * returns only the roster detail fields, coerced and cleaned the same way the
 * CSV importer's buildStudentDoc cleans a parsed row - strings trimmed, email
 * lower-cased, Yes/No accepted as either boolean or string, blanks dropped
 * rather than stored as empty.
 *
 * Shared by the students POST and PATCH so a student added or edited by hand
 * ends up with the same document shape as an imported one; before this, POST
 * hand-wrote a handful of these fields and ignored the rest.
 */
export function normalizeRosterDetails(input: Record<string, unknown>): Record<string, unknown> {
  return checkRosterDetails(input).values;
}

/** One value the server could not use, with the reason - what an edit reports instead of dropping it silently. */
export interface RosterRejection {
  field: string;
  label: string;
  /** Short reason, e.g. "must be Yes or No". */
  reason: string;
}

/** Select fields whose form box offers ONLY the listed options. */
const CLOSED_LIST_KEYS = new Set(["studentType", "gender"]);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
function isRealIsoDate(s: string): boolean {
  if (!ISO_DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * The same cleaning as normalizeRosterDetails, but it also says which values it could not use and why, instead of
 * leaving them out without a word (a Yes/No that is neither, a number that is not one, a handicapped type that is not
 * H/V/O).
 *
 * `strict` (the Edit form's save) additionally holds a CHANGED date, email and list choice to their rules - a real
 * YYYY-MM-DD date, an address with an @, one of the listed options (matched ignoring case, stored as listed). Left
 * off, those are stored as typed exactly as before, which is what the Add Student form and the student's own profile
 * edit still rely on.
 *
 * `current` is the student as stored. A value the form simply re-sends UNCHANGED is never rejected - the Edit form
 * sends every field on every save, and an older record may hold something (a date typed another way, a lower-case
 * gender) that would not pass today. Only a value the person actually changed is held to the rules; an unchanged one
 * is treated exactly as before. Without `current` every value counts as changed.
 */
export function checkRosterDetails(
  input: Record<string, unknown>,
  current?: Partial<StudentRecord>,
  options: { strict?: boolean } = {}
): { values: Record<string, unknown>; rejected: RosterRejection[] } {
  const strict = options.strict === true;
  const out: Record<string, unknown> = {};
  const rejected: RosterRejection[] = [];
  for (const key of ROSTER_DETAIL_KEYS) {
    if (!(key in input)) continue;
    const field = ROSTER_FIELD_BY_KEY.get(key);
    const raw = input[key];
    // An explicit null (only ever sent by the Edit form's
    // writeBlanksAsNull - see rosterFormToPayload) means the user actively
    // cleared this field - write it through as a real clear, distinct from
    // the key being absent altogether (nothing to change).
    if (raw === null) { out[key] = null; continue; }
    if (raw === undefined) continue;

    const label = field?.label ?? key;
    // True when the person changed this field (so a bad value is their mistake to be told about).
    const changed = (() => {
      if (!current || !field) return true;
      const sent = typeof raw === "boolean" ? (raw ? "Yes" : "No") : String(raw).trim();
      return sent !== rosterFieldFormValue(field, current);
    })();
    const reject = (reason: string) => { if (changed) rejected.push({ field: key, label, reason }); };

    if (field?.kind === "yesno") {
      if (typeof raw === "boolean") { out[key] = raw; continue; }
      const t = String(raw).trim().toUpperCase();
      if (t === "YES" || t === "Y" || t === "TRUE") out[key] = true;
      else if (t === "NO" || t === "N" || t === "FALSE") out[key] = false;
      else if (t) reject("must be Yes or No");
      continue;
    }

    if (field?.kind === "number") {
      const m = typeof raw === "number" ? raw : Number(String(raw).match(/\d+(\.\d+)?/)?.[0]);
      if (Number.isFinite(m)) out[key] = m;
      else if (String(raw).trim()) reject("must be a number");
      continue;
    }

    if (key === "handicappedType") {
      const t = String(raw).trim().toUpperCase();
      if (t === "H" || t === "V" || t === "O") out[key] = t;
      else if (t) reject("must be H, V or O");
      continue;
    }

    const s = String(raw).trim();
    if (!s) continue;

    if (strict) {
      if (field?.kind === "date" && !isRealIsoDate(s)) {
        if (changed) { reject("must be a real date in YYYY-MM-DD form"); continue; }
      }
      if (key === "email" && !/^\S+@\S+$/.test(s)) {
        if (changed) { reject("must be an email address (it needs an @)"); continue; }
      }
      // Only the plain closed lists. Caste is a "select" too but its form box also takes a typed value (Other / a
      // value from before the dropdown), so it must not be held to its list.
      if (field?.kind === "select" && CLOSED_LIST_KEYS.has(key) && field.options && field.options.length > 0) {
        const match = field.options.find((o) => o.toLowerCase() === s.toLowerCase());
        // Listed (any case): stored as listed. Not listed: kept only when it is the value already stored (an older
        // record the form just re-sent), otherwise refused.
        if (match && changed) { out[key] = match; continue; }
        if (!match && changed) { reject(`must be one of: ${field.options.join(", ")}`); continue; }
      }
    }
    out[key] = key === "email" ? s.toLowerCase() : key === "admissionType" ? admissionTypeOf(s) : s;
  }
  return { values: out, rejected };
}

function ordinalYear(year: number) {
  const suffix = year === 1 ? "st" : year === 2 ? "nd" : year === 3 ? "rd" : "th";
  return `${year}${suffix} Year`;
}

/**
 * A field's value on a student, rendered for display. Returns "" when unset so
 * callers can decide how to show a blank (the detail view uses an em dash).
 */
export function rosterFieldDisplay(field: RosterField, student: Partial<StudentRecord>): string {
  const raw = (student as Record<string, unknown>)[field.key];
  if (raw === undefined || raw === null || raw === "") return "";
  if (field.kind === "yesno") return raw ? "Yes" : "No";
  if (field.key === "year" && typeof raw === "number") return ordinalYear(raw);
  return String(raw);
}

/**
 * A field's value as a form input string. Booleans become "Yes"/"No" to match
 * the select options; numbers stringify; anything unset is "".
 */
export function rosterFieldFormValue(field: RosterField, student: Partial<StudentRecord>): string {
  const raw = (student as Record<string, unknown>)[field.key];
  if (raw === undefined || raw === null) return "";
  if (field.kind === "yesno") return raw ? "Yes" : "No";
  return String(raw);
}

/**
 * Turns the form's all-strings state back into the typed payload the students
 * API expects - the same coercions the CSV importer applies (see importRow),
 * so a manual add and an imported row store identically shaped documents.
 * Blank values are omitted rather than written as empty.
 */
export function rosterFormToPayload(
  values: Record<string, string>,
  options?: { writeBlanksAsNull?: boolean }
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of EDITABLE_ROSTER_FIELDS) {
    const v = (values[f.key] ?? "").trim();
    if (!v) {
      // On Add, a never-entered field is correctly omitted (nothing to
      // preserve). On Edit, the form is pre-filled from the student's
      // current values, so a blank here means the user actively cleared it
      // (e.g. Secondary Department back to "Not specified") - write an
      // explicit null so the update actually removes it, instead of the
      // omitted key leaving the old value untouched on the document.
      if (options?.writeBlanksAsNull) out[f.key] = null;
      continue;
    }
    if (f.kind === "yesno") {
      out[f.key] = v.toLowerCase() === "yes";
    } else if (f.kind === "number") {
      const n = Number(v);
      if (Number.isFinite(n)) out[f.key] = n;
    } else if (f.key === "year") {
      const n = Number(v);
      if (Number.isFinite(n)) out[f.key] = n;
    } else if (f.key === "email") {
      out[f.key] = v.toLowerCase();
    } else {
      out[f.key] = v;
    }
  }
  return out;
}
