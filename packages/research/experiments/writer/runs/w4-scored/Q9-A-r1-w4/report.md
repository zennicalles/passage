**The sources found do not show AlphaFold 3 clearly beating classical docking: it outperforms unaided Vina on PoseBusters-style benchmarks, but a pocket-informed classical baseline comes close to it, and on novel complexes a physics-based docking study reports better results than co-folding [P12](https://pubmed.ncbi.nlm.nih.gov/PMC11947795), [P49](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking), [P50](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking), [P30](https://doi.org/10.64898/2025.12.09.693161).**

On the PoseBusters set, AlphaFold 3 is reported to produce more ligand poses within 2 Å than AutoDock Vina and RoseTTAFold All-Atom, and a 2026 review reports 76.4% docking accuracy, 50% greater than physics-based methods [P12](https://pubmed.ncbi.nlm.nih.gov/PMC11947795), [P76](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). The gap narrows against a pocket-informed classical baseline, and a 2025 preprint finds physics-based docking better for novel complexes with low similarity to the PDB [P50](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking), [P30](https://doi.org/10.64898/2025.12.09.693161). The main limit is that AlphaFold 3 gives no binding affinity, and most accuracy figures come from benchmarks whose training overlap and ligand novelty vary [P43](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t), [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/).

## Key studies

| Study | Design and population | Intervention or comparison | Primary result | Key secondary result |
| --- | --- | --- | --- | --- |
| Cross-docking and redocking benchmark (training-set cases) | Retrospective benchmark; crossdock cases for GSK-3β, AChE and BACE1 present in training data [P19](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AlphaFold 3 and Boltz-2 vs DiffDock and GNINA 1.3 rigid, crossdocking [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AF3 mean HA-RMSD 0.76 ± 1.25 Å, 92.1% success (N=127); GNINA 1.3 rigid 3.97 ± 2.56 Å, 13.6% (N=125) [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | Boltz-2 1.07 ± 1.59 Å, 89.5% (N=95); DiffDock 1.26 ± 1.39 Å, 93.5% (N=92) [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) |
| LiPP | Benchmark of 311 nonredundant lipid-protein complex structures [P53](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AlphaFold 3, Chai-1, RoseTTAFold AA, DiffDock-L vs AutoDock Vina [P53](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AF3 success rate 76.1% under RMSD < 2 Å [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AF3 success rate 47.2% for structures not seen during training [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/) |
| Mpro pose and potency benchmark | Pose prediction for ligands against SARS-CoV-2 and MERS-CoV main protease [P79](https://pubmed.ncbi.nlm.nih.gov/41429653/), [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/) | AlphaFold3, Boltz-2, DiffDock, Gnina vs Glide, AutoDock Vina, FlexS [P79](https://pubmed.ncbi.nlm.nih.gov/41429653/) | AF3 pose success rate 88.1%; average ligand RMSD 1.12 Å [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/) | Potency MAE 0.606 pIC50 (MERS-CoV Mpro) and 0.724 (SARS-CoV-2 Mpro) using AF3 poses [P81](https://pubmed.ncbi.nlm.nih.gov/41429653/) |

## The evidence

### Benchmarks against classical docking

A 2025 benchmark finds deep learning cofolding methods generally outperform conventional algorithms, with AlphaFold 3 performing best overall when deep MSAs are available [P3](https://pubmed.ncbi.nlm.nih.gov/PMC12851923), [P7](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). A 2025 journal paper reports AlphaFold 3 with higher success than AutoDock Vina and RoseTTAFold All-Atom on PoseBusters [P12](https://pubmed.ncbi.nlm.nih.gov/PMC11947795). A company blog reports AlphaFold 3 producing significantly more pocket-aligned ligand RMSD < 2 Å poses than Vina on PoseBusters [P43](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t).

### Stronger classical baselines

A company blog built an open-source baseline using pocket information that outperforms blind AlphaFold 3 on PoseBusters and comes much closer to pocket-specified AlphaFold 3 [P50](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking). The same blog notes that the AlphaFold 3 paper's main docking baseline was out-of-the-box Vina, which does not represent the best classical accuracy [P49](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking).

### Novel and out-of-distribution complexes

A 2025 preprint finds physics-based docking outperforms co-folding for novel complexes with low similarity to the PDB, while co-folding success depends on similarity to the training set [P30](https://doi.org/10.64898/2025.12.09.693161). On the Runs N' Poses benchmark, a Polaris leaderboard lists AlphaFold3 at a success rate of 15.068 across 2,073 systems released after 30 September 2021 [P86](https://polarishub.io/benchmarks/plinder-org/runs-n-poses), [P88](https://polarishub.io/benchmarks/plinder-org/runs-n-poses).

## Safety

A company blog reports that AlphaFold 3 still violates ligand chirality in about 4.4% of benchmark cases [P44](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t). A 2026 review reports AlphaFold 3 struggles with ligand poses for ions and peptides in GPCRs and shows minimal correlation between predicted and experimental binding affinities [P77](https://pubmed.ncbi.nlm.nih.gov/PMC13099841).

## What the evidence does not establish

### Novel ligands and pockets

Generalisation to new or uncommon pockets is the main gap: the LiPP benchmark reports a drop from 76.1% to 47.2% for structures unseen in training [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/). A 2025 benchmark notes that deep learning methods remain challenged by new or uncommon prediction targets [P3](https://pubmed.ncbi.nlm.nih.gov/PMC12851923).

### Affinity and downstream use

AlphaFold 3 outputs a pose and a confidence, not a binding affinity, so its poses do not establish potency [P43](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t). A 2025 preprint on cryptic pockets finds ligand pLDDT correlates only somewhat with ligand pose RMSD (R² = 0.35) [P24](https://doi.org/10.64898/2026.01.04.697564).

### Conflicting comparisons with docking

Estimates of AlphaFold 3 relative to physics-based docking disagree: a 2026 review reports 50% greater accuracy, while a 2025 preprint finds docking better on novel complexes and a 2024 blog finds a pocket-informed baseline close to AlphaFold 3 [P76](https://pubmed.ncbi.nlm.nih.gov/PMC13099841), [P30](https://doi.org/10.64898/2025.12.09.693161), [P50](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking). Reported comparisons mostly use PoseBusters and benchmark sets with training overlap, so they may overstate performance on truly novel targets [P14](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P30](https://doi.org/10.64898/2025.12.09.693161).

*Searched on 12 December 2026: 12 searches of PubMed, preprint servers, the web and ClinicalTrials.gov. The newest source cited is from September 2026; the newest found, October 2026.*

## Sources

1. [Benchmarking HelixFold3-Predicted Holo Structures for Relative Free Energy Perturbation Calculations](https://pubmed.ncbi.nlm.nih.gov/PMC11947795). PubMed, 2025. Cited as P12.
2. [Approaching AlphaFold 3 docking accuracy in 100 lines of code](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking). inductive.bio. Cited as P49, P50.
3. [Comparative Assessment of the Utility of Co-Folding and Docking for Small-Molecule Drug Design](https://doi.org/10.64898/2025.12.09.693161). bioRxiv preprint, not peer reviewed, 2025. Cited as P30.
4. [The transformative impact of AI-enabled AlphaFold 3: evolution, current status, and future prospects in structural biology](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). PubMed, 2026. Cited as P76, P77.
5. [What AlphaFold3 Changes for Binding and Complex Prediction — and What It Doesn't — Orbion Blog](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t). orbion.life. Cited as P43, P44.
6. [The LiPP Benchmark Set for Modeling Lipid–Protein Complexes: Comparison of Co-Folding and Docking Methods](https://pubmed.ncbi.nlm.nih.gov/42268396/). PubMed, 2026. Cited as P53, P54.
7. [Cross-docking and redocking reveal distinct determinants of success in physics-based and AI-driven binding pose prediction in protein–ligand complexes](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). PubMed, 2026. Cited as P14, P19, P20.
8. [A Comparative Study of Deep Learning and Classical Modeling Approaches for Protein–Ligand Binding Pose and Affinity Prediction in Coronavirus Main Proteases](https://pubmed.ncbi.nlm.nih.gov/41429653/). PubMed, 2025. Cited as P79, P80, P81.
9. [Assessing the potential of deep learning for protein–ligand docking](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). PubMed, 2025. Cited as P3, P7.
10. [runs-n-poses | Polaris](https://polarishub.io/benchmarks/plinder-org/runs-n-poses). polarishub.io. Cited as P86, P88.
11. [The Influence of Ligands on AlphaFold3 Prediction of Cryptic Pockets](https://doi.org/10.64898/2026.01.04.697564). bioRxiv preprint, not peer reviewed, 2026. Cited as P24.
