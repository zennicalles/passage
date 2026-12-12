**AlphaFold 3 is reported to beat classical docking on pose accuracy in standard benchmarks, but on novel, low-similarity complexes one 2025 preprint finds physics-based docking does better, and the sources found give no matched AF3-versus-docking success rate for that setting [P74](https://pubmed.ncbi.nlm.nih.gov/PMC13099841), [P30](https://doi.org/10.64898/2025.12.09.693161), [P12](https://pubmed.ncbi.nlm.nih.gov/PMC11947795).**

On standard benchmarks a 2026 review reports AF3 at 76.4% protein-ligand docking accuracy, 50% greater than physics-based methods, but a web post shows a pocket-informed open-source baseline beating blind AF3, so the margin depends on the comparator [P76](https://pubmed.ncbi.nlm.nih.gov/PMC13099841), [P50](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking). Reported success rates for AF3 on the same kind of task range from 15.068 to 92.1%, depending on the benchmark set and success criterion [P88](https://polarishub.io/benchmarks/plinder-org/runs-n-poses), [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P89](https://polarishub.io/benchmarks/plinder-org/runs-n-poses). The main limit is novel targets with low similarity to the training set, where the sources found give no direct AF3 versus classical docking rate [P30](https://doi.org/10.64898/2025.12.09.693161), [P3](https://pubmed.ncbi.nlm.nih.gov/PMC12851923).

## Key studies

| Study | Design and population | Intervention or comparison | Primary result | Key secondary result |
| --- | --- | --- | --- | --- |
| Cross-docking and redocking benchmark | Benchmark of training-set cases; GSK-3β, AChE and BACE1; N = 92 to 127 per method [P19](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AlphaFold 3 and Boltz-2 (receptor-independent) vs DiffDock and GNINA 1.3 rigid (crossdock) [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P21](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AF3 mean HA-RMSD 0.76 ± 1.25 Å, 92.1% success; GNINA 1.3 rigid 3.97 ± 2.56 Å, 13.6% success [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | DiffDock crossdock 1.26 ± 1.39 Å, 93.5% success, not distinguishable from AF3; GNINA redock 87.3% [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P21](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) |
| Liu et al. (coronavirus Mpro comparison) | Comparative benchmark, 2025; SARS-CoV-2 and MERS-CoV Mpro ligands from ASAP Antiviral Challenge 2025 [P79](https://pubmed.ncbi.nlm.nih.gov/41429653/), [P83](https://pubmed.ncbi.nlm.nih.gov/41429653/) | AlphaFold3, Boltz-2, DiffDock, Gnina vs Glide, AutoDock Vina and FlexS poses [P79](https://pubmed.ncbi.nlm.nih.gov/41429653/) | AlphaFold3 pose success 88.1%, mean LRMSD 1.12 Å, highest pose accuracy of methods tested [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/) | AF3 poses gave lowest pIC50 MAE: 0.606 (MERS-CoV Mpro) and 0.724 (SARS-CoV-2 Mpro) [P81](https://pubmed.ncbi.nlm.nih.gov/41429653/) |
| Runs N' Poses | Co-folding benchmark of 2,073 protein-ligand systems released after 30 September 2021 [P86](https://polarishub.io/benchmarks/plinder-org/runs-n-poses) | AlphaFold3 vs Boltz-1, Chai-1 and Protenix co-folding; no docking baseline listed [P88](https://polarishub.io/benchmarks/plinder-org/runs-n-poses) | AlphaFold3 success_rate 15.068; rmsd_success_rate 17.808; mean_lddt_pli 0.304 [P88](https://polarishub.io/benchmarks/plinder-org/runs-n-poses) | Chai-1 success_rate 4.688; Boltz-1 5.556; success requires LDDT-PLI above 0.8 and BiSyRMSD below 2 [P88](https://polarishub.io/benchmarks/plinder-org/runs-n-poses), [P89](https://polarishub.io/benchmarks/plinder-org/runs-n-poses) |
| LiPP benchmark | Benchmark, 2026; 311 nonredundant lipid-protein complex structures [P53](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AlphaFold 3, Chai-1, RoseTTAFold AA, DiffDock-L and AutoDock Vina for lipid poses [P53](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AlphaFold 3 success 76.1% under RMSD below 2 Å [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AF3 success drops to 47.2% for structures not seen during training [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/) |

## The evidence

### Standard benchmarks

The 2024 AF3 paper reports a large improvement in protein-ligand structure prediction without a separate docking step [P69](https://pubmed.ncbi.nlm.nih.gov/PMC11168924). A 2025 PoseBench study reports that DL cofolding methods generally outperform conventional algorithms but remain challenged by new or uncommon targets [P3](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). In that study AF3 performed best overall when deep MSAs were available for a target, with Chai-1 better otherwise [P7](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). A web post reports AF3 beating Vina on PoseBusters with Fisher's exact test P = 2.27 × 10⁻¹³ against Vina [P43](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t). A 2025 preprint reports that AF3 can be compared with docking results from AutoDock Vina and that its success depends on binding site and ligand pose similarity to the training set [P30](https://doi.org/10.64898/2025.12.09.693161).

### Downstream and cross-docking

A 2025 HelixFold3 study notes AF3 has a higher PoseBusters success rate than AutoDock Vina and RoseTTAFold All-Atom, but its binding-site accuracy and downstream utility have not been thoroughly evaluated [P12](https://pubmed.ncbi.nlm.nih.gov/PMC11947795). In redocking, GNINA 1.3 and DiffDock recover near-native poses far better than in cross-docking, while AF3 was evaluated only in a receptor-independent setting [P17](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558).

## Safety

AF3 struggles to predict ligand-binding poses for ions and peptides in GPCRs and shows minimal correlation between predicted and experimental binding affinities [P77](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). The diffusion model can hallucinate plausible-looking but wrong structure for novel ligands and violates ligand chirality in about 4.4% of benchmark cases [P44](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t).

## What the evidence does not establish

### Disagreement across benchmarks

The estimates for AF3 differ widely: 88.1% pose success in a coronavirus Mpro set, 92.1% on cases in training data, 76.1% on lipid complexes and 15.068 on the Runs N' Poses leaderboard [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/), [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/), [P88](https://polarishub.io/benchmarks/plinder-org/runs-n-poses). These gaps reflect different sets and criteria, so none of them is a general accuracy figure [P89](https://polarishub.io/benchmarks/plinder-org/runs-n-poses), [P19](https://pubmed.ncbi.nlm.nih.gov/PMC13551558).

### Novel and low-similarity targets

A 2025 preprint reports that physics-based docking outperforms co-folding for novel complexes with low similarity to the PDB, while a 2025 benchmark finds DL methods generally outperform conventional algorithms [P30](https://doi.org/10.64898/2025.12.09.693161), [P3](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). The Runs N' Poses set was built to test generalisation, and a 2025 preprint reports that co-folding works for complexes similar to the training data but fails to generalise to novel data [P26](https://doi.org/10.64898/2025.12.09.693161), [P86](https://polarishub.io/benchmarks/plinder-org/runs-n-poses).

### Comparator set-up and ligand classes

Local redocking on predefined pockets gives success rates that are an upper bound for cross-docking [P28](https://doi.org/10.64898/2025.12.09.693161). The benchmarks found are for small molecules and lipids; a 2026 lipid study found AF3 dropping to 47.2% on unseen structures, and no source gives an affinity-level accuracy for AF3 [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/), [P43](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t).

*Searched on 12 December 2026: 12 searches of PubMed, preprint servers, the web and ClinicalTrials.gov. The newest source cited is from September 2026; the newest found, October 2026.*

## Sources

1. [The transformative impact of AI-enabled AlphaFold 3: evolution, current status, and future prospects in structural biology](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). PubMed, 2026. Cited as P74, P76, P77.
2. [Comparative Assessment of the Utility of Co-Folding and Docking for Small-Molecule Drug Design](https://doi.org/10.64898/2025.12.09.693161). bioRxiv preprint, not peer reviewed, 2025. Cited as P26, P28, P30.
3. [Benchmarking HelixFold3-Predicted Holo Structures for Relative Free Energy Perturbation Calculations](https://pubmed.ncbi.nlm.nih.gov/PMC11947795). PubMed, 2025. Cited as P12.
4. [Approaching AlphaFold 3 docking accuracy in 100 lines of code](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking). inductive.bio. Cited as P50.
5. [runs-n-poses | Polaris](https://polarishub.io/benchmarks/plinder-org/runs-n-poses). polarishub.io. Cited as P86, P88, P89.
6. [Cross-docking and redocking reveal distinct determinants of success in physics-based and AI-driven binding pose prediction in protein–ligand complexes](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). PubMed, 2026. Cited as P17, P19, P20, P21.
7. [Assessing the potential of deep learning for protein–ligand docking](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). PubMed, 2025. Cited as P3, P7.
8. [A Comparative Study of Deep Learning and Classical Modeling Approaches for Protein–Ligand Binding Pose and Affinity Prediction in Coronavirus Main Proteases](https://pubmed.ncbi.nlm.nih.gov/41429653/). PubMed, 2025. Cited as P79, P80, P81, P83.
9. [The LiPP Benchmark Set for Modeling Lipid–Protein Complexes: Comparison of Co-Folding and Docking Methods](https://pubmed.ncbi.nlm.nih.gov/42268396/). PubMed, 2026. Cited as P53, P54.
10. [Accurate structure prediction of biomolecular interactions with AlphaFold 3](https://pubmed.ncbi.nlm.nih.gov/PMC11168924). PubMed, 2024. Cited as P69.
11. [What AlphaFold3 Changes for Binding and Complex Prediction — and What It Doesn't — Orbion Blog](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t). orbion.life. Cited as P43, P44.
