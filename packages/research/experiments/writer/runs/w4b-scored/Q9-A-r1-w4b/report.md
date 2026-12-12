**AlphaFold 3 gave the highest pose success (88.1%) of the docking and co-folding tools tested on coronavirus main protease ligands, but a 2025 preprint finds physics-based docking beats it on novel complexes [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/), [P30](https://doi.org/10.64898/2025.12.09.693161).**

On complexes similar to its training data, AlphaFold 3 places ligands correctly at high rates, with 88.1% success on main protease ligands and 92.1% on cross-docking cases with GSK-3β, BACE1 and AChE, both from 2025–2026 studies [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/), [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). Its success falls to 47.2% on lipid-protein structures unseen in training, and a 2025 preprint reports that physics-based docking outperforms it on novel complexes with low similarity to the PDB [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/), [P30](https://doi.org/10.64898/2025.12.09.693161). The main limit is that the sources give few matched head-to-head figures against AutoDock Vina, so the size of the advantage over classical docking is not established [P49](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking), [P30](https://doi.org/10.64898/2025.12.09.693161).

## Key studies

| Study | Design and population | Intervention or comparison | Primary result | Key secondary result |
| --- | --- | --- | --- | --- |
| Liu et al., 2025 | Pose and affinity benchmark on SARS-CoV-2 and MERS-CoV main protease ligands from the ASAP Antiviral Challenge 2025 [P79](https://pubmed.ncbi.nlm.nih.gov/41429653/), [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/) | AlphaFold3, Boltz-2, DiffDock, Gnina vs Glide, AutoDock Vina, FlexS [P79](https://pubmed.ncbi.nlm.nih.gov/41429653/), [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/) | AlphaFold3 success rate 88.1%, average LRMSD 1.12 Å, the highest pose accuracy of the methods tested [P80](https://pubmed.ncbi.nlm.nih.gov/41429653/) | pIC50 MAE 0.606 (MERS-CoV Mpro) and 0.724 (SARS-CoV-2 Mpro) using AlphaFold3 poses [P81](https://pubmed.ncbi.nlm.nih.gov/41429653/) |
| LiPP benchmark (Yang et al., 2026) | Benchmark of 311 nonredundant lipid-protein complex structures [P53](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AlphaFold 3, Chai-1, RoseTTAFold AA, DiffDock-L and AutoDock Vina for lipid pose prediction [P53](https://pubmed.ncbi.nlm.nih.gov/42268396/) | AlphaFold 3 RMSD < 2 Å success 76.1% overall, 47.2% for structures not seen during training [P54](https://pubmed.ncbi.nlm.nih.gov/42268396/) | not reported in the sources |
| Cross-docking and redocking study (2026) | Redocking and cross-docking benchmark on GSK-3β, BACE1 and AChE complexes, shared crossdock condition [P19](https://pubmed.ncbi.nlm.nih.gov/PMC13551558), [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AlphaFold 3, Boltz-2, DiffDock, GNINA 1.3 rigid under crossdock [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | AlphaFold 3 mean HA-RMSD 0.76 ± 1.25 Å, 92.1% success (N=127); GNINA 1.3 13.6% success (N=125) [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) | DiffDock 93.5% success (N=92), indistinguishable from AlphaFold 3 [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558) |

## The evidence

### Benchmarks against conventional docking

A 2025 journal benchmark of primary and multiligand docking found DL cofolding methods generally outperform conventional algorithms, P2Rank with AutoDock Vina, but remain challenged by new or uncommon targets [P3](https://pubmed.ncbi.nlm.nih.gov/PMC12851923), [P7](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). In that benchmark AlphaFold 3 performed best overall when deep MSAs were available for a target, with Chai-1 best otherwise [P7](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). A 2026 journal review reports AlphaFold 3 reached 76.4% accuracy in protein-ligand docking, a 1.8-fold improvement over prior approaches and 50% greater accuracy than physics-based methods, as reported in that review [P76](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). A 2024 blog quotes the AlphaFold 3 paper as saying it greatly outperforms classical docking tools like Vina, and it finds AlphaFold 3 beats Vina on PoseBusters pose accuracy [P49](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking), [P47](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking). The same blog reports that a pocket-informed open-source baseline built in about 100 lines of code outperforms blind AlphaFold 3 on the PoseBusters dataset, and comes closer to pocket-specified AlphaFold 3 [P50](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking), [P47](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking).

### Target families

In a 2026 study of GSK-3β, BACE1 and AChE, AlphaFold 3 and DiffDock showed essentially indistinguishable success rates, while GNINA 1.3 was a clear outlier [P20](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). A 2025 study found AlphaFold3 poses gave the most accurate potency predictions by its scoring method, with the lowest error in pIC50 units [P81](https://pubmed.ncbi.nlm.nih.gov/41429653/).

## Safety

A 2024 blog reports AlphaFold 3 still violates ligand chirality in about 4.4% of benchmark cases and can hallucinate plausible but wrong poses for novel ligands [P44](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t), [P43](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t).

## What the evidence does not establish

### Novel complexes and generalisation

A 2025 preprint finds physics-based docking outperforms co-folding for novel complexes with low similarity to PDB complexes, while co-folding success depends mainly on similarity to the training set [P30](https://doi.org/10.64898/2025.12.09.693161). Runs N' Poses, as reported in that preprint, shows co-folding methods work well on complexes similar to training data but fail to generalise to novel data [P26](https://doi.org/10.64898/2025.12.09.693161). The disagreement with the 2025 benchmark is partly one of setting: that benchmark used AlphaFold 3-predicted apo-like structures without specified pockets for all methods [P4](https://pubmed.ncbi.nlm.nih.gov/PMC12851923), [P3](https://pubmed.ncbi.nlm.nih.gov/PMC12851923).

### Ions, peptides and affinity

A 2026 review reports AlphaFold 3 struggles to predict ligand-binding poses for ions and peptides in targets such as GPCRs, and shows minimal correlation between predicted and experimental binding affinities [P77](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). AlphaFold 3 outputs a pose and a confidence, not a binding affinity [P43](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t).

*Searched on 12 December 2026: 12 searches of PubMed, preprint servers, the web and ClinicalTrials.gov. The newest source cited is from September 2026; the newest found, October 2026.*

## Sources

1. [A Comparative Study of Deep Learning and Classical Modeling Approaches for Protein–Ligand Binding Pose and Affinity Prediction in Coronavirus Main Proteases](https://pubmed.ncbi.nlm.nih.gov/41429653/). PubMed, 2025. Cited as P79, P80, P81.
2. [Comparative Assessment of the Utility of Co-Folding and Docking for Small-Molecule Drug Design](https://doi.org/10.64898/2025.12.09.693161). bioRxiv preprint, not peer reviewed, 2025. Cited as P26, P30.
3. [Cross-docking and redocking reveal distinct determinants of success in physics-based and AI-driven binding pose prediction in protein–ligand complexes](https://pubmed.ncbi.nlm.nih.gov/PMC13551558). PubMed, 2026. Cited as P19, P20.
4. [The LiPP Benchmark Set for Modeling Lipid–Protein Complexes: Comparison of Co-Folding and Docking Methods](https://pubmed.ncbi.nlm.nih.gov/42268396/). PubMed, 2026. Cited as P53, P54.
5. [Approaching AlphaFold 3 docking accuracy in 100 lines of code](https://www.inductive.bio/blog/strong-baseline-for-alphafold-3-docking). inductive.bio. Cited as P47, P49, P50.
6. [Assessing the potential of deep learning for protein–ligand docking](https://pubmed.ncbi.nlm.nih.gov/PMC12851923). PubMed, 2025. Cited as P3, P4, P7.
7. [The transformative impact of AI-enabled AlphaFold 3: evolution, current status, and future prospects in structural biology](https://pubmed.ncbi.nlm.nih.gov/PMC13099841). PubMed, 2026. Cited as P76, P77.
8. [What AlphaFold3 Changes for Binding and Complex Prediction — and What It Doesn't — Orbion Blog](https://www.orbion.life/blog/what-alphafold3-changes-for-binding-and-complex-prediction-and-what-it-doesn-t). orbion.life. Cited as P43, P44.
